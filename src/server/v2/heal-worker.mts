import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import type { CoverageRow } from '../../shared/coverage.ts';
import type { FlowMinuteRow } from '../../shared/flow.ts';
import { SIZE_EDGES, STATS_VERSION, type FootprintMinuteRow, type StoredBin, type TradeStats } from '../../shared/footprint.ts';
import { HOUR_MS, decodeHour, fullerFootprint, type HistoryColumn, type HistoryLatest, type HistoryRows } from '../../shared/history-hour.ts';
import { liquidationKey, type Liquidation } from '../../shared/liquidations.ts';
import { LT_LENGTH } from '../../shared/lt-sample.ts';
import type { Print } from '../../shared/prints.ts';
import type { Column } from '../../shared/recorder.ts';
import { fullerFlowMinute } from '../../shared/recording-merge.ts';

/**
 * Off-thread worker for local-server SQLite self-healing (`healer.mts`): fetches, verifies, strictly decodes, deduplicates,
 * sorts by `(instIdx, t)`, and packs `m1/<hour>.bin` payloads into compact transferable typed arrays so neither HTTP I/O nor
 * binary decoding nor whole-hour JS reconstruction ever stalls the recorder's main event loop.
 *
 * Security & product-boundary invariants:
 * - Strictly allows ONLY three fixed BTC URLs (no `hours.json`, no bulk export, no other coins, no arbitrary URLs, `redirect: 'error'`).
 * - Sends `Authorization: Bearer <pass>` ONLY to `HEAL_VERIFY_URL` (`.../v1/data/btc/latest.json`) and immediately discards `link`.
 * - Never sends the pass to public `m1` URLs, never writes to disk, and never opens SQLite.
 */

export const HEAL_VERIFY_URL = 'https://history.liquiditymapper.com/v1/data/btc/latest.json';
export const HEAL_LATEST_URL = 'https://history.liquiditymapper.com/v1/btc/latest.json';
export function healHourUrl(hour: number): string {
  if (!Number.isSafeInteger(hour) || hour <= 0 || hour % HOUR_MS !== 0) throw new Error('invalid heal hour');
  return `https://history.liquiditymapper.com/v1/btc/m1/${String(hour).padStart(13, '0')}.bin`;
}

const DATA_LINK = /^\/v1\/d\/[A-Za-z0-9_-]{43}\/$/;
const JSON_MAX_BYTES = 1 << 20;
const ERROR_PEEK_BYTES = 4 << 10;
export const HOUR_MAX_BYTES = 64 << 20;
const MAX_PRINTS_PER_HOUR = 400_000;
const MAX_FP_BINS_PER_HOUR = 2_000_000;
const MAX_COL_BINS_PER_HOUR = 2_000_000;
const VERIFY_TIMEOUT_MS = 15_000;
const HOUR_TIMEOUT_MS = 30_000;
const BUCKETS = SIZE_EDGES.length;

export type HealFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Compact transferable representation of one decoded & intra-hour reconciled `m1/<hour>.bin` file, sorted by `(instIdx, t)`. */
export interface PackedHour {
  hour: number;
  hasFootprint: boolean;
  names: string[];
  columns: {
    instIdx: Uint16Array;
    t: Float64Array;
    n: Uint32Array;
    step: Float64Array;
    binOffset: Uint32Array;
    binCount: Uint32Array;
    ltIdx: Int32Array;
    ltN: Uint32Array;
    bins: Int32Array;
    bid: Float32Array;
    ask: Float32Array;
    lt: Float32Array;
  };
  flow: {
    instIdx: Uint16Array;
    t: Float64Array;
    hasPx: Uint8Array;
    data: Float32Array;
  };
  prints: {
    instIdx: Uint16Array;
    t: Float64Array;
    side: Uint8Array;
    price: Float64Array;
    usd: Float64Array;
    hasSpan: Uint8Array;
    lo: Float64Array;
    hi: Float64Array;
    n: Uint32Array;
  };
  liquidations: {
    instIdx: Uint16Array;
    t: Float64Array;
    side: Uint8Array;
    price: Float64Array;
    usd: Float64Array;
    reported: Float64Array;
    kind: Uint8Array;
  };
  footprint: {
    instIdx: Uint16Array;
    t: Float64Array;
    step: Float64Array;
    counted: Uint8Array;
    binOffset: Uint32Array;
    binCount: Uint32Array;
    bins: Int32Array;
    /** Float64 preserves full precision for legacy kind-7 footprint records as well as kind-11 records. */
    buy: Float64Array;
    sell: Float64Array;
    buyN: Uint32Array;
    sellN: Uint32Array;
    hasStats: Uint8Array;
    statsBuyN: Uint32Array;
    statsSellN: Uint32Array;
    statsBuckets: Float64Array;
    bigOffset: Int32Array;
    bigCount: Uint32Array;
    big: Float64Array;
  };
  coverage: CoverageRow[];
}

export interface UnpackedHour {
  hour: number;
  hasFootprint: boolean;
  columns: HistoryColumn[];
  flow: FlowMinuteRow[];
  prints: Print[];
  liquidations: Liquidation[];
  footprint: FootprintMinuteRow[];
  coverage: CoverageRow[];
}

export interface UnpackedTradeSlice {
  flow: FlowMinuteRow[];
  prints: Print[];
  liquidations: Liquidation[];
  footprint: FootprintMinuteRow[];
  coverage: CoverageRow[];
}

export type ToHealWorker =
  | { t: 'verify'; id: number; pass: string }
  | { t: 'latest'; id: number }
  | { t: 'hour'; id: number; hour: number }
  | { t: 'cancel' };

export type FromHealWorker =
  | { id: number; t: 'verify'; ok: true }
  | { id: number; t: 'verify'; ok: false; status: 'refused' | 'unreachable' | 'cancelled' }
  | { id: number; t: 'latest'; ok: true; latest: HistoryLatest }
  | { id: number; t: 'latest'; ok: false; status: 'unreachable' | 'cancelled' }
  | { id: number; t: 'hour'; ok: true; missing: true }
  | { id: number; t: 'hour'; ok: true; missing: false; packed: PackedHour }
  | { id: number; t: 'hour'; ok: false; status: 'unreachable' | 'corrupt' | 'cancelled' };

const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
const isHourOrNull = (v: unknown): v is number | null => v === null || (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v % HOUR_MS === 0);

/** Binary search the first index in a slab sorted by `(instIdx, t)` where `instIdx >= targetIdx` (and `t >= fromT` when equal). */
function lowerBoundInst(instIdx: Uint16Array, t: Float64Array, targetIdx: number, fromT: number): number {
  let lo = 0, hi = instIdx.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const mInst = instIdx[mid]!;
    if (mInst < targetIdx || (mInst === targetIdx && t[mid]! < fromT)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Pack a decoded hour file into compact transferable typed arrays sorted by `(instIdx, t)` after intra-hour deduplication. */
export function packDecodedHour(
  hour: number,
  columnsIn: readonly HistoryColumn[],
  rows: Pick<HistoryRows, 'flow' | 'prints' | 'liquidations' | 'footprint' | 'coverage'>,
): { packed: PackedHour; transfer: ArrayBuffer[] } | null {
  if (rows.prints.length > MAX_PRINTS_PER_HOUR) return null;

  const names: string[] = [];
  const nameIds = new Map<string, number>();
  const idxOf = (name: string): number => {
    let i = nameIds.get(name);
    if (i === undefined) { i = names.length; names.push(name); nameIds.set(name, i); }
    return i;
  };

  // 1. Depth columns: keep fullest copy (highest `n`) per `(inst, t)`, sorted by `(instIdx, t)`.
  const colMap = new Map<string, HistoryColumn>();
  for (const c of columnsIn) {
    const key = `${c.inst}|${c.column.t}`, prev = colMap.get(key);
    if (!prev || c.column.n > prev.column.n) colMap.set(key, c);
  }
  const cols = [...colMap.values()].map(c => ({ c, idx: idxOf(c.inst) })).sort((a, b) => a.idx - b.idx || a.c.column.t - b.c.column.t);
  const colLen = cols.length;
  let totalColBins = 0, totalLt = 0;
  for (const { c } of cols) {
    totalColBins += c.column.bins.length;
    if (totalColBins > MAX_COL_BINS_PER_HOUR) return null;
    if (c.column.lt && c.column.lt.length === LT_LENGTH && (c.column.ltN ?? 0) > 0) totalLt++;
  }
  const cInst = new Uint16Array(colLen), cT = new Float64Array(colLen), cN = new Uint32Array(colLen), cStep = new Float64Array(colLen);
  const cOff = new Uint32Array(colLen), cCnt = new Uint32Array(colLen), cLtIdx = new Int32Array(colLen), cLtN = new Uint32Array(colLen);
  const cBins = new Int32Array(totalColBins), cBid = new Float32Array(totalColBins), cAsk = new Float32Array(totalColBins);
  const cLt = new Float32Array(totalLt * LT_LENGTH);
  let binAt = 0, ltAt = 0;
  for (let i = 0; i < colLen; i++) {
    const { idx, c: { step, column: col } } = cols[i]!;
    cInst[i] = idx; cT[i] = col.t; cN[i] = col.n; cStep[i] = step;
    cOff[i] = binAt; cCnt[i] = col.bins.length;
    cBins.set(col.bins, binAt); cBid.set(col.bid, binAt); cAsk.set(col.ask, binAt);
    binAt += col.bins.length;
    if (col.lt && col.lt.length === LT_LENGTH && (col.ltN ?? 0) > 0) {
      cLtIdx[i] = ltAt; cLtN[i] = col.ltN!;
      cLt.set(col.lt, ltAt * LT_LENGTH);
      ltAt++;
    } else {
      cLtIdx[i] = -1; cLtN[i] = 0;
    }
  }

  // 2. Flow rows: reconcile duplicate copies via `fullerFlowMinute`, sorted by `(instIdx, t)`.
  const flowMap = new Map<string, FlowMinuteRow>();
  for (const row of rows.flow) {
    const key = `${row.inst}|${row.t}`, merged = fullerFlowMinute(flowMap.get(key), row);
    if (merged) flowMap.set(key, merged);
  }
  const flows = [...flowMap.values()].map(r => ({ r, idx: idxOf(r.inst) })).sort((a, b) => a.idx - b.idx || a.r.t - b.r.t);
  const fInst = new Uint16Array(flows.length), fT = new Float64Array(flows.length), fHasPx = new Uint8Array(flows.length);
  const fData = new Float32Array(flows.length * 180);
  for (let i = 0; i < flows.length; i++) {
    const { idx, r } = flows[i]!;
    fInst[i] = idx; fT[i] = r.t; fHasPx[i] = r.px?.length === 60 ? 1 : 0;
    const base = i * 180;
    fData.set(r.buy, base); fData.set(r.sell, base + 60);
    if (r.px?.length === 60) fData.set(r.px, base + 120);
  }

  // 3. Prints: preserve distinct same-millisecond prints, sorted by `(instIdx, t)`.
  const prints = rows.prints.map((p, seq) => ({ p, idx: idxOf(p.id), seq })).sort((a, b) => a.idx - b.idx || a.p.t - b.p.t || a.seq - b.seq);
  const pInst = new Uint16Array(prints.length), pT = new Float64Array(prints.length), pSide = new Uint8Array(prints.length);
  const pPrice = new Float64Array(prints.length), pUsd = new Float64Array(prints.length), pHasSpan = new Uint8Array(prints.length);
  const pLo = new Float64Array(prints.length), pHi = new Float64Array(prints.length), pN = new Uint32Array(prints.length);
  for (let i = 0; i < prints.length; i++) {
    const { idx, p } = prints[i]!;
    pInst[i] = idx; pT[i] = p.t; pSide[i] = p.side === 'buy' ? 1 : 0; pPrice[i] = p.price; pUsd[i] = p.usd;
    if (p.lo !== undefined && p.hi !== undefined && p.n !== undefined && p.n > 1) {
      pHasSpan[i] = 1; pLo[i] = p.lo; pHi[i] = p.hi; pN[i] = p.n;
    }
  }

  // 4. Liquidations: deduplicated within file by `liquidationKey`, sorted by `(instIdx, t)`.
  const liqSeen = new Set<string>(), liqs: { l: Liquidation; idx: number }[] = [];
  for (const l of rows.liquidations) {
    const k = liquidationKey(l);
    if (liqSeen.has(k)) continue;
    liqSeen.add(k); liqs.push({ l, idx: idxOf(l.id) });
  }
  liqs.sort((a, b) => a.idx - b.idx || a.l.t - b.l.t);
  const lInst = new Uint16Array(liqs.length), lT = new Float64Array(liqs.length), lSide = new Uint8Array(liqs.length);
  const lPrice = new Float64Array(liqs.length), lUsd = new Float64Array(liqs.length), lRep = new Float64Array(liqs.length), lKind = new Uint8Array(liqs.length);
  for (let i = 0; i < liqs.length; i++) {
    const { idx, l } = liqs[i]!;
    lInst[i] = idx; lT[i] = l.t; lSide[i] = l.side === 'long' ? 1 : 0;
    lPrice[i] = l.price; lUsd[i] = l.usd; lRep[i] = l.reported; lKind[i] = l.kind === 'bankruptcy' ? 1 : 0;
  }

  // 5. Footprint rows: reconcile duplicates per `(inst, t)` via `fullerFootprint`, sorted by `(instIdx, t)`.
  const fpMap = new Map<string, FootprintMinuteRow>();
  for (const r of rows.footprint) {
    const key = `${r.inst}|${r.t}`, prev = fpMap.get(key);
    if (!prev || fullerFootprint(prev, r)) fpMap.set(key, r);
  }
  const fps = [...fpMap.values()].map(r => ({ r, idx: idxOf(r.inst) })).sort((a, b) => a.idx - b.idx || a.r.t - b.r.t);
  let totalFpBins = 0, totalBig = 0;
  for (const { r } of fps) {
    totalFpBins += r.bins.length;
    if (totalFpBins > MAX_FP_BINS_PER_HOUR) return null;
    if (r.stats?.big) totalBig += r.stats.big.length;
  }
  const fpInst = new Uint16Array(fps.length), fpT = new Float64Array(fps.length), fpStep = new Float64Array(fps.length);
  const fpCounted = new Uint8Array(fps.length), fpOff = new Uint32Array(fps.length), fpCnt = new Uint32Array(fps.length);
  const fpBins = new Int32Array(totalFpBins), fpBuy = new Float64Array(totalFpBins), fpSell = new Float64Array(totalFpBins);
  const fpBuyN = new Uint32Array(totalFpBins), fpSellN = new Uint32Array(totalFpBins);
  const fpHasStats = new Uint8Array(fps.length), fpSBuyN = new Uint32Array(fps.length), fpSSellN = new Uint32Array(fps.length);
  const fpBuckets = new Float64Array(fps.length * BUCKETS * 2);
  const fpBigOff = new Int32Array(fps.length), fpBigCnt = new Uint32Array(fps.length), fpBig = new Float64Array(totalBig);
  let fpAt = 0, bigAt = 0;
  for (let i = 0; i < fps.length; i++) {
    const { idx, r } = fps[i]!;
    const counted = r.bins.length > 0 && r.bins.every(b => b.length === 5);
    fpInst[i] = idx; fpT[i] = r.t; fpStep[i] = r.step; fpCounted[i] = counted ? 1 : 0;
    fpOff[i] = fpAt; fpCnt[i] = r.bins.length;
    for (const b of r.bins) {
      fpBins[fpAt] = b[0]; fpBuy[fpAt] = b[1]; fpSell[fpAt] = b[2];
      fpBuyN[fpAt] = counted ? b[3]! : 0; fpSellN[fpAt] = counted ? b[4]! : 0;
      fpAt++;
    }
    if (r.stats) {
      fpHasStats[i] = 1; fpSBuyN[i] = r.stats.buyN; fpSSellN[i] = r.stats.sellN;
      const bBase = i * BUCKETS * 2;
      for (let k = 0; k < BUCKETS; k++) { fpBuckets[bBase + k] = r.stats.buy[k] ?? 0; fpBuckets[bBase + BUCKETS + k] = r.stats.sell[k] ?? 0; }
      if (r.stats.big !== undefined) {
        fpBigOff[i] = bigAt; fpBigCnt[i] = r.stats.big.length;
        for (let k = 0; k < r.stats.big.length; k++) fpBig[bigAt++] = r.stats.big[k]!;
      } else {
        fpBigOff[i] = -1; fpBigCnt[i] = 0;
      }
    } else {
      fpBigOff[i] = -1; fpBigCnt[i] = 0;
    }
  }

  const packed: PackedHour = {
    hour,
    hasFootprint: rows.footprint.length > 0,
    names,
    columns: { instIdx: cInst, t: cT, n: cN, step: cStep, binOffset: cOff, binCount: cCnt, ltIdx: cLtIdx, ltN: cLtN, bins: cBins, bid: cBid, ask: cAsk, lt: cLt },
    flow: { instIdx: fInst, t: fT, hasPx: fHasPx, data: fData },
    prints: { instIdx: pInst, t: pT, side: pSide, price: pPrice, usd: pUsd, hasSpan: pHasSpan, lo: pLo, hi: pHi, n: pN },
    liquidations: { instIdx: lInst, t: lT, side: lSide, price: lPrice, usd: lUsd, reported: lRep, kind: lKind },
    footprint: {
      instIdx: fpInst, t: fpT, step: fpStep, counted: fpCounted, binOffset: fpOff, binCount: fpCnt,
      bins: fpBins, buy: fpBuy, sell: fpSell, buyN: fpBuyN, sellN: fpSellN,
      hasStats: fpHasStats, statsBuyN: fpSBuyN, statsSellN: fpSSellN, statsBuckets: fpBuckets,
      bigOffset: fpBigOff, bigCount: fpBigCnt, big: fpBig,
    },
    coverage: rows.coverage,
  };

  const transfer: ArrayBuffer[] = [
    cInst.buffer, cT.buffer, cN.buffer, cStep.buffer, cOff.buffer, cCnt.buffer, cLtIdx.buffer, cLtN.buffer, cBins.buffer, cBid.buffer, cAsk.buffer, cLt.buffer,
    fInst.buffer, fT.buffer, fHasPx.buffer, fData.buffer,
    pInst.buffer, pT.buffer, pSide.buffer, pPrice.buffer, pUsd.buffer, pHasSpan.buffer, pLo.buffer, pHi.buffer, pN.buffer,
    lInst.buffer, lT.buffer, lSide.buffer, lPrice.buffer, lUsd.buffer, lRep.buffer, lKind.buffer,
    fpInst.buffer, fpT.buffer, fpStep.buffer, fpCounted.buffer, fpOff.buffer, fpCnt.buffer, fpBins.buffer, fpBuy.buffer, fpSell.buffer, fpBuyN.buffer, fpSellN.buffer,
    fpHasStats.buffer, fpSBuyN.buffer, fpSSellN.buffer, fpBuckets.buffer, fpBigOff.buffer, fpBigCnt.buffer, fpBig.buffer,
  ];
  return { packed, transfer };
}

/** Unpack depth columns for ONE instrument in `[from, to)` directly from a sorted `PackedHour` (zero work for other instruments). */
export function unpackDepthColumnsFor(p: PackedHour, inst: string, from: number, to: number): Map<number, Column[]> {
  const byStep = new Map<number, Column[]>();
  const targetIdx = p.names.indexOf(inst);
  if (targetIdx < 0) return byStep;
  const cols = p.columns;
  for (let i = lowerBoundInst(cols.instIdx, cols.t, targetIdx, from); i < cols.t.length && cols.instIdx[i] === targetIdx; i++) {
    const t = cols.t[i]!;
    if (t >= to) break;
    const off = cols.binOffset[i]!, cnt = cols.binCount[i]!, ltIdx = cols.ltIdx[i]!, step = cols.step[i]!;
    let list = byStep.get(step);
    if (!list) { list = []; byStep.set(step, list); }
    list.push({
      t,
      n: cols.n[i]!,
      bins: cols.bins.slice(off, off + cnt),
      bid: cols.bid.slice(off, off + cnt),
      ask: cols.ask.slice(off, off + cnt),
      ...(ltIdx >= 0 ? { lt: cols.lt.slice(ltIdx * LT_LENGTH, (ltIdx + 1) * LT_LENGTH), ltN: cols.ltN[i]! } : {}),
    });
  }
  return byStep;
}

function unpackFootprintRow(p: PackedHour, i: number, instName: string): FootprintMinuteRow {
  const fp = p.footprint;
  const off = fp.binOffset[i]!, cnt = fp.binCount[i]!, counted = fp.counted[i] === 1;
  const bins: StoredBin[] = new Array<StoredBin>(cnt);
  for (let k = 0; k < cnt; k++) {
    const j = off + k;
    bins[k] = counted
      ? [fp.bins[j]!, fp.buy[j]!, fp.sell[j]!, fp.buyN[j]!, fp.sellN[j]!]
      : [fp.bins[j]!, fp.buy[j]!, fp.sell[j]!];
  }
  let stats: TradeStats | null = null;
  if (fp.hasStats[i] === 1) {
    const bBase = i * BUCKETS * 2;
    const buy = Array.from({ length: BUCKETS }, (_, k) => fp.statsBuckets[bBase + k]!);
    const sell = Array.from({ length: BUCKETS }, (_, k) => fp.statsBuckets[bBase + BUCKETS + k]!);
    const bigOff = fp.bigOffset[i]!, bigCnt = fp.bigCount[i]!;
    const big = bigOff >= 0 ? Array.from({ length: bigCnt }, (_, k) => fp.big[bigOff + k]!) : undefined;
    stats = { buyN: fp.statsBuyN[i]!, sellN: fp.statsSellN[i]!, buy, sell, v: STATS_VERSION, ...(big !== undefined ? { big } : {}) };
  }
  return { inst: instName, t: fp.t[i]!, step: fp.step[i]!, bins, stats };
}

/** Checks in O(log N + 60) with zero allocations whether any footprint row of `inst` in `p` has a step incompatible with `localStep`. */
export function hasIncompatibleFootprintStep(p: PackedHour, inst: string, localStep: number): boolean {
  const targetIdx = p.names.indexOf(inst);
  if (targetIdx < 0) return false;
  const fp = p.footprint;
  for (let i = lowerBoundInst(fp.instIdx, fp.t, targetIdx, -Infinity); i < fp.t.length && fp.instIdx[i] === targetIdx; i++) {
    const srcStep = fp.step[i]!;
    if (!(srcStep > 0)) return true;
    if (srcStep === localStep) continue;
    const factor = localStep / srcStep;
    const rounded = Math.round(factor);
    if (!(srcStep < localStep) || rounded < 2 || Math.abs(factor - rounded) > 1e-6) return true;
  }
  return false;
}

/** Unpack trade-side data for ONE instrument in `[from, to)` directly from a sorted `PackedHour` (bounded main-thread turn work). */
export function unpackTradeSliceFor(p: PackedHour, inst: string, from: number, to: number): UnpackedTradeSlice {
  const flow: FlowMinuteRow[] = [], prints: Print[] = [], liquidations: Liquidation[] = [], footprint: FootprintMinuteRow[] = [];
  const coverage: CoverageRow[] = [];
  for (const c of p.coverage) {
    if (c.metric === 'trades' && c.inst === inst && c.to > from && c.from < to) coverage.push(c);
  }
  const targetIdx = p.names.indexOf(inst);
  if (targetIdx < 0) return { flow, prints, liquidations, footprint, coverage };

  const fl = p.flow;
  for (let i = lowerBoundInst(fl.instIdx, fl.t, targetIdx, from); i < fl.t.length && fl.instIdx[i] === targetIdx; i++) {
    const t = fl.t[i]!;
    if (t >= to) break;
    const base = i * 180;
    flow.push({
      inst,
      t,
      buy: fl.data.slice(base, base + 60),
      sell: fl.data.slice(base + 60, base + 120),
      ...(fl.hasPx[i] === 1 ? { px: fl.data.slice(base + 120, base + 180) } : {}),
    });
  }

  const pr = p.prints;
  for (let i = lowerBoundInst(pr.instIdx, pr.t, targetIdx, from); i < pr.t.length && pr.instIdx[i] === targetIdx; i++) {
    const t = pr.t[i]!;
    if (t >= to) break;
    prints.push({
      t,
      id: inst,
      side: pr.side[i] === 1 ? 'buy' : 'sell',
      price: pr.price[i]!,
      usd: pr.usd[i]!,
      ...(pr.hasSpan[i] === 1 ? { lo: pr.lo[i]!, hi: pr.hi[i]!, n: pr.n[i]! } : {}),
    });
  }

  const lq = p.liquidations;
  for (let i = lowerBoundInst(lq.instIdx, lq.t, targetIdx, from); i < lq.t.length && lq.instIdx[i] === targetIdx; i++) {
    const t = lq.t[i]!;
    if (t >= to) break;
    liquidations.push({
      t,
      id: inst,
      side: lq.side[i] === 1 ? 'long' : 'short',
      price: lq.price[i]!,
      usd: lq.usd[i]!,
      reported: lq.reported[i]!,
      kind: lq.kind[i] === 1 ? 'bankruptcy' : 'fill',
    });
  }

  const fp = p.footprint;
  for (let i = lowerBoundInst(fp.instIdx, fp.t, targetIdx, from); i < fp.t.length && fp.instIdx[i] === targetIdx; i++) {
    const t = fp.t[i]!;
    if (t >= to) break;
    footprint.push(unpackFootprintRow(p, i, inst));
  }

  return { flow, prints, liquidations, footprint, coverage };
}

/** Unpack a `PackedHour` completely (retained for tests and diagnostic tools; `LocalHealer` uses per-instrument sliced unpackers). */
export function unpackHour(p: PackedHour): UnpackedHour {
  const { names } = p;
  const columns: HistoryColumn[] = [];
  for (let i = 0; i < p.columns.t.length; i++) {
    const off = p.columns.binOffset[i]!, cnt = p.columns.binCount[i]!, ltIdx = p.columns.ltIdx[i]!;
    columns.push({
      inst: names[p.columns.instIdx[i]!]!,
      step: p.columns.step[i]!,
      column: {
        t: p.columns.t[i]!,
        n: p.columns.n[i]!,
        bins: p.columns.bins.slice(off, off + cnt),
        bid: p.columns.bid.slice(off, off + cnt),
        ask: p.columns.ask.slice(off, off + cnt),
        ...(ltIdx >= 0 ? { lt: p.columns.lt.slice(ltIdx * LT_LENGTH, (ltIdx + 1) * LT_LENGTH), ltN: p.columns.ltN[i]! } : {}),
      },
    });
  }

  const flow: FlowMinuteRow[] = [];
  for (let i = 0; i < p.flow.t.length; i++) {
    const base = i * 180;
    flow.push({
      inst: names[p.flow.instIdx[i]!]!,
      t: p.flow.t[i]!,
      buy: p.flow.data.slice(base, base + 60),
      sell: p.flow.data.slice(base + 60, base + 120),
      ...(p.flow.hasPx[i] === 1 ? { px: p.flow.data.slice(base + 120, base + 180) } : {}),
    });
  }

  const prints: Print[] = [];
  for (let i = 0; i < p.prints.t.length; i++) {
    prints.push({
      t: p.prints.t[i]!,
      id: names[p.prints.instIdx[i]!]!,
      side: p.prints.side[i] === 1 ? 'buy' : 'sell',
      price: p.prints.price[i]!,
      usd: p.prints.usd[i]!,
      ...(p.prints.hasSpan[i] === 1 ? { lo: p.prints.lo[i]!, hi: p.prints.hi[i]!, n: p.prints.n[i]! } : {}),
    });
  }

  const liquidations: Liquidation[] = [];
  for (let i = 0; i < p.liquidations.t.length; i++) {
    liquidations.push({
      t: p.liquidations.t[i]!,
      id: names[p.liquidations.instIdx[i]!]!,
      side: p.liquidations.side[i] === 1 ? 'long' : 'short',
      price: p.liquidations.price[i]!,
      usd: p.liquidations.usd[i]!,
      reported: p.liquidations.reported[i]!,
      kind: p.liquidations.kind[i] === 1 ? 'bankruptcy' : 'fill',
    });
  }

  const footprint: FootprintMinuteRow[] = [];
  for (let i = 0; i < p.footprint.t.length; i++) {
    footprint.push(unpackFootprintRow(p, i, names[p.footprint.instIdx[i]!]!));
  }

  return { hour: p.hour, hasFootprint: p.hasFootprint, columns, flow, prints, liquidations, footprint, coverage: p.coverage };
}

/** Stream a `Response` body with a strict incremental byte cap so an oversized decoded response is aborted immediately. */
async function readBounded(res: Response, maxBytes: number): Promise<ArrayBuffer | null> {
  const announced = Number(res.headers?.get('content-length'));
  if (Number.isFinite(announced) && announced > maxBytes) { await res.body?.cancel(); return null; }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const body = await res.arrayBuffer();
    return body.byteLength > maxBytes ? null : body;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (chunks.length === 1 && chunks[0]!.byteOffset === 0 && chunks[0]!.byteLength === chunks[0]!.buffer.byteLength) {
    return chunks[0]!.buffer as ArrayBuffer;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out.buffer;
}

/** Returns true when a 401/403 verify response looks like a Cloudflare WAF/HTML challenge rather than a Worker pass refusal. */
function isHtmlChallenge(contentType: string | null, peek: ArrayBuffer | null): boolean {
  if (contentType && contentType.toLowerCase().includes('text/html')) return true;
  if (!peek || peek.byteLength === 0) return false;
  const text = new TextDecoder().decode(peek).trimStart().toLowerCase();
  return text.startsWith('<!doctype') || text.startsWith('<html');
}

/**
 * Minimal strict 3-URL fetcher for SQLite self-healing:
 * 1. `HEAL_VERIFY_URL` (ONLY URL sent `Authorization: Bearer <pass>`, link validated then discarded immediately)
 * 2. `HEAL_LATEST_URL` (no auth header)
 * 3. `healHourUrl(hour)` (no auth header, 64 MiB streaming decoded cap, strict binary decode)
 */
export class HealFetcher {
  constructor(private readonly fetchFn: HealFetch = (url, init) => globalThis.fetch(url, init)) {}

  async #read(
    url: string,
    pass: string | null,
    timeoutMs: number,
    maxBytes: number,
    signal?: AbortSignal,
  ): Promise<{ status: number; contentType: string | null; body: ArrayBuffer | null } | 'cancelled' | 'unreachable'> {
    const signals = [AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])];
    try {
      const res = await this.fetchFn(url, {
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.any(signals),
        ...(pass !== null ? { headers: { authorization: `Bearer ${pass}` } } : {}),
      });
      const contentType = res.headers?.get('content-type') ?? null;
      if (res.status === 404) { await res.body?.cancel(); return { status: 404, contentType, body: null }; }
      if (res.status === 401 || res.status === 403) {
        if (pass === null) { await res.body?.cancel(); return 'unreachable'; }
        const peek = await readBounded(res, ERROR_PEEK_BYTES);
        return { status: res.status, contentType, body: peek };
      }
      if (!res.ok) { await res.body?.cancel(); return 'unreachable'; }
      const body = await readBounded(res, maxBytes);
      if (body === null) return 'unreachable';
      return { status: 200, contentType, body };
    } catch {
      return signal?.aborted ? 'cancelled' : 'unreachable';
    }
  }

  async verify(pass: string, signal?: AbortSignal): Promise<{ ok: true } | { ok: false; status: 'refused' | 'unreachable' | 'cancelled' }> {
    const got = await this.#read(HEAL_VERIFY_URL, pass, VERIFY_TIMEOUT_MS, JSON_MAX_BYTES, signal);
    if (got === 'cancelled' || got === 'unreachable') return { ok: false, status: got };
    if (got.status === 401 || got.status === 403) {
      // Bare WAF/HTML challenge pages say nothing about the membership; treat them as transient unreachable.
      return { ok: false, status: isHtmlChallenge(got.contentType, got.body) ? 'unreachable' : 'refused' };
    }
    if (got.status !== 200 || !got.body) return { ok: false, status: 'unreachable' };
    try {
      const raw = JSON.parse(new TextDecoder().decode(got.body)) as { first?: unknown; through?: unknown; sets?: unknown; link?: unknown } | null;
      // Validate the manifest and secret-link format, then immediately discard `link` (never stored, returned, or logged).
      if (!raw || typeof raw !== 'object' || !isTime(raw.first) || !isTime(raw.through)
        || typeof raw.link !== 'string' || !DATA_LINK.test(raw.link)
        || !raw.sets || typeof raw.sets !== 'object' || !Object.values(raw.sets).every(isTime)) {
        return { ok: false, status: 'unreachable' };
      }
      return { ok: true };
    } catch {
      return { ok: false, status: 'unreachable' };
    }
  }

  async latest(signal?: AbortSignal): Promise<{ ok: true; latest: HistoryLatest } | { ok: false; status: 'unreachable' | 'cancelled' }> {
    const got = await this.#read(HEAL_LATEST_URL, null, VERIFY_TIMEOUT_MS, JSON_MAX_BYTES, signal);
    if (got === 'cancelled' || got === 'unreachable') return { ok: false, status: got };
    if (got.status !== 200 || !got.body) return { ok: false, status: 'unreachable' };
    try {
      const raw = JSON.parse(new TextDecoder().decode(got.body)) as HistoryLatest | null;
      // The service writes the coin in capitals.
      if (!raw || typeof raw !== 'object' || raw.v !== 1 || String(raw.coin).toUpperCase() !== 'BTC'
        || !isHourOrNull(raw.first) || !isHourOrNull(raw.last) || !isHourOrNull(raw.open)
        || !raw.steps || typeof raw.steps !== 'object') {
        return { ok: false, status: 'unreachable' };
      }
      const steps: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw.steps)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) steps[k] = v;
      const trades = Array.isArray(raw.trades) ? raw.trades.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, 64) : undefined;
      return { ok: true, latest: { v: 1, coin: 'btc', first: raw.first, last: raw.last, open: raw.open, steps, ...(trades ? { trades } : {}) } };
    } catch {
      return { ok: false, status: 'unreachable' };
    }
  }

  async fetchHour(hour: number, signal?: AbortSignal): Promise<{ ok: true; missing: true } | { ok: true; missing: false; packed: PackedHour; transfer: ArrayBuffer[] } | { ok: false; status: 'unreachable' | 'corrupt' | 'cancelled' }> {
    let url: string;
    try { url = healHourUrl(hour); } catch { return { ok: false, status: 'corrupt' }; }
    const got = await this.#read(url, null, HOUR_TIMEOUT_MS, HOUR_MAX_BYTES, signal);
    if (got === 'cancelled' || got === 'unreachable') return { ok: false, status: got };
    if (got.status === 404) return { ok: true, missing: true };
    if (got.status !== 200 || !got.body) return { ok: false, status: 'unreachable' };
    // Strict binary decode rejects truncated/half-sealed hour files so partial data is never persisted to SQLite.
    const decoded = decodeHour(got.body, -Infinity, true);
    if (!decoded || decoded.hour !== hour) return { ok: false, status: 'corrupt' };
    const packedRes = packDecodedHour(hour, decoded.columns, decoded.rows);
    if (!packedRes) return { ok: false, status: 'corrupt' };
    return { ok: true, missing: false, packed: packedRes.packed, transfer: packedRes.transfer };
  }
}

if (!isMainThread && parentPort && (workerData as { healWorker?: unknown } | null)?.healWorker === true) {
  const port = parentPort, fetcher = new HealFetcher();
  const active = new Map<number, AbortController>();
  const startAbort = (id: number): AbortController => {
    const ctrl = new AbortController();
    active.set(id, ctrl);
    return ctrl;
  };
  const endAbort = (id: number, ctrl: AbortController): void => {
    if (active.get(id) === ctrl) active.delete(id);
  };
  port.on('message', (m: ToHealWorker) => {
    if (m.t === 'cancel') {
      for (const ctrl of active.values()) ctrl.abort();
      active.clear();
      return;
    }
    const ctrl = startAbort(m.id);
    if (m.t === 'verify') {
      void fetcher.verify(m.pass, ctrl.signal).then(res => {
        endAbort(m.id, ctrl);
        port.postMessage(res.ok ? { id: m.id, t: 'verify', ok: true } : { id: m.id, t: 'verify', ok: false, status: res.status } satisfies FromHealWorker);
      }).catch(() => {
        endAbort(m.id, ctrl);
        port.postMessage({ id: m.id, t: 'verify', ok: false, status: 'unreachable' } satisfies FromHealWorker);
      });
    } else if (m.t === 'latest') {
      void fetcher.latest(ctrl.signal).then(res => {
        endAbort(m.id, ctrl);
        port.postMessage(res.ok ? { id: m.id, t: 'latest', ok: true, latest: res.latest } : { id: m.id, t: 'latest', ok: false, status: res.status } satisfies FromHealWorker);
      }).catch(() => {
        endAbort(m.id, ctrl);
        port.postMessage({ id: m.id, t: 'latest', ok: false, status: 'unreachable' } satisfies FromHealWorker);
      });
    } else if (m.t === 'hour') {
      void fetcher.fetchHour(m.hour, ctrl.signal).then(res => {
        endAbort(m.id, ctrl);
        if (!res.ok) port.postMessage({ id: m.id, t: 'hour', ok: false, status: res.status } satisfies FromHealWorker);
        else if (res.missing) port.postMessage({ id: m.id, t: 'hour', ok: true, missing: true } satisfies FromHealWorker);
        else port.postMessage({ id: m.id, t: 'hour', ok: true, missing: false, packed: res.packed } satisfies FromHealWorker, res.transfer);
      }).catch(() => {
        endAbort(m.id, ctrl);
        port.postMessage({ id: m.id, t: 'hour', ok: false, status: 'corrupt' } satisfies FromHealWorker);
      });
    }
  });
}
