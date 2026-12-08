/**
 * "Unusual for this group" (Plus, BTC only): the floating panel opened from the positions pane's header button (`Groups`). Compares each
 * HyperTracker band's net buying or selling over the last 24 hours against that band's own median 24-hour move over the prior 28 days.
 *
 * Rows are plain accessible DOM elements (no canvas) and the panel rewrites itself only when its data, units, clock or split changes, so
 * nothing flickers under a still pointer when background refreshes arrive.
 */
import { el } from '../dom.ts';
import { clock, timeZone, zoneName, type TimeZone } from '../format.ts';
import { hlName, hlTag } from '../hl-sides.ts';
import { t } from '../i18n.ts';
import { openPanel, segmented, type Panel } from '../ui.ts';
import { inCoins, signedAmount } from '../units.ts';
import { replaying } from '../replay/clock.ts';
import { UNUSUAL_MIN_COVER, type FlowSplit, type GroupFlows, type UnusualBand, type UnusualResult } from '../group-flows.ts';
import type { Positions } from './positions.ts';

/** Label for the positions pane's header button: plain "Groups", or with the most unusual band when >= 2×. */
export function groupsButtonText(res: UnusualResult, coins = false): string {
  if (res.status === 'ok' && res.lead && res.lead.times !== null) {
    const shown = coins ? res.lead.netCoin : res.lead.net;
    const dir = shown >= 0 ? t('buying') : t('selling');
    return `${t('Groups')} · ${hlTag(res.lead.key)} ${dir} ${res.lead.times.toFixed(1)}×`;
  }
  return t('Groups');
}

/** Formatted figure and tone for one row of the "Unusual for this group" panel. */
export function groupRowFigure(band: UnusualBand, coins: boolean): { text: string; tone: 'buy' | 'sell' | 'flat'; bold: boolean } {
  const shown = coins ? band.netCoin : band.net;
  const amt = signedAmount(shown);
  const text = band.times !== null ? `${amt} · ${band.times.toFixed(1)}×` : amt;
  const tone: 'buy' | 'sell' | 'flat' = shown > 0 ? 'buy' : shown < 0 ? 'sell' : 'flat';
  return { text, tone, bold: band.times !== null && band.times >= 2 };
}

type PanelState = 'ok' | 'loading' | 'no-answer' | 'no-history' | 'old' | 'incomplete';
interface PanelSnap { sig: string; split: FlowSplit; coins: boolean; tz: TimeZone; state: PanelState; res: UnusualResult; choose: boolean }

/** What the panel says while too little of the last 24 hours is held: how much is, how much it takes, and when that should be (to the hour). */
export function incompleteText(res: Extract<UnusualResult, { status: 'incomplete' }>): string {
  const hour = 3_600_000, back = Math.ceil(res.back / hour) * hour;
  return t('Only {n} of the last 24 hours have data, and this comparison needs {needed}. It should be back around {time}.',
    { n: Math.floor(res.covered * 24), needed: Math.ceil(UNUSUAL_MIN_COVER * 24), time: `${clock(back, true)} ${zoneName(timeZone(), back)}` });
}

export class GroupsPanel {
  #panel: Panel | null = null;
  #signature = '';

  constructor(private readonly positions: Positions, private readonly flows: GroupFlows) {}

  get open(): boolean { return this.#panel !== null; }

  #available(): boolean {
    return this.positions.offered && this.positions.env.coin() === 'BTC' && !this.positions.env.replay() && !replaying();
  }

  toggle(anchor: HTMLElement): void {
    if (this.#panel?.anchor === anchor) { this.#panel.close(); return; }
    if (!this.#available()) { this.#panel?.close(); return; }
    this.#signature = '';
    this.flows.ensureRecent(Date.now(), () => this.sync());
    const snap = this.#snapshot(Date.now());
    this.#panel = openPanel(
      anchor,
      { title: t('Unusual for this group'), width: 430, align: 'right', onClose: () => { this.#panel = null; this.#signature = ''; } },
      (_tools, body) => this.#build(body, snap),
    );
  }

  close(): void { this.#panel?.close(); }

  /** Redraw the open panel only when its data, units, clock or split actually changed. */
  sync(): void {
    if (!this.#panel) return;
    if (!this.#available()) { this.#panel.close(); return; }
    const snap = this.#snapshot(Date.now());
    if (snap.sig === this.#signature) return;
    this.#panel.render((_tools, body) => this.#build(body, snap));
  }

  #snapshot(now: number): PanelSnap {
    const split = this.positions.prefs.value.groupsSplit, coins = inCoins(), tz = timeZone();
    const res = this.flows.unusual(now, split);
    const state: PanelState = res.status === 'ok' ? 'ok'
      : this.flows.recentLoading(now) ? 'loading'
      : this.flows.refused || this.flows.failedRecent(now) ? 'no-answer'
      : res.status === 'no-history' ? 'no-history'
      : res.status === 'old' ? 'old'
      : 'incomplete';
    const detail = state === 'ok' && res.status === 'ok'
      ? [res.asOf, res.bands.map(b => [b.key, Math.round(b.net), coins ? b.netCoin.toPrecision(4) : '', b.times === null ? '' : b.times.toFixed(2)])]
      : res.status === 'old' ? [res.asOf]
      : res.status === 'incomplete' ? [Math.floor(res.covered * 24), Math.ceil(res.back / 3_600_000)]
      : [];
    // The choice is there while either side of it has something to show.
    const choose = state === 'ok' || state === 'loading' || this.flows.unusual(now, split === 'pnl' ? 'size' : 'pnl').status === 'ok';
    return { sig: JSON.stringify([split, coins, tz, state, choose, detail]), split, coins, tz, state, res, choose };
  }

  #build(body: HTMLElement, snap: PanelSnap): void {
    this.#signature = snap.sig;
    const seg = segmented(
      [['pnl', t('By profit')], ['size', t('By size')]],
      snap.split,
      next => {
        const split: FlowSplit = next === 'size' ? 'size' : 'pnl';
        if (split === this.positions.prefs.value.groupsSplit) return;
        this.positions.prefs.set({ groupsSplit: split });
        this.sync();
      },
    );
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', t('Unusual for this group'));
    Array.from(seg.children).forEach((child, i) => { if (child instanceof HTMLElement) child.dataset.focus = `gf-split:${i}`; });

    // A note in place of the rows needs none of their room.
    const stage = el('div', { class: snap.state === 'ok' || snap.state === 'loading' ? 'gf-stage' : 'gf-stage gf-brief' });
    body.append(
      ...(snap.choose ? [el('div', { class: 'gf-top' }, seg)] : []),
      el('p', { class: 'panel-note gf-intro', textContent: t('Net buying or selling in the last 24 hours, against each group\'s own usual day.') }),
      stage,
    );

    if (snap.state === 'loading') {
      stage.append(el('p', { class: 'panel-note gf-state', textContent: t('Loading…') }));
      return;
    }
    if (snap.state === 'no-answer') {
      stage.append(el('p', { class: 'panel-note gf-state', textContent: t('Group flows could not be read.') }));
      return;
    }
    if (snap.state === 'no-history') {
      stage.append(el('p', { class: 'panel-note gf-state', textContent: t('Not enough history yet.') }));
      return;
    }
    if (snap.state === 'old' && snap.res.status === 'old') {
      const when = `${clock(snap.res.asOf, true)} ${zoneName(snap.tz, snap.res.asOf)}`;
      stage.append(el('p', { class: 'panel-note gf-state', textContent: t('Group flow data is out of date: the newest snapshot is from {time}.', { time: when }) }));
      return;
    }
    if (snap.state !== 'ok' || snap.res.status !== 'ok') {
      stage.append(el('p', { class: 'panel-note gf-state', textContent: snap.res.status === 'incomplete' ? incompleteText(snap.res) : t('No group flow data yet.') }));
      return;
    }

    const list = el('div', { class: 'gf-list', role: 'list' });
    for (const band of snap.res.bands) {
      const fig = groupRowFigure(band, snap.coins);
      const ratio = band.times !== null ? Math.min(1, band.times / 4) : 0;
      const soft = band.times !== null && band.times < 1.5;
      const sellBar = el('i', { class: `gf-bar gf-sell${soft ? ' gf-soft' : ''}` });
      const buyBar = el('i', { class: `gf-bar gf-buy${soft ? ' gf-soft' : ''}` });
      sellBar.style.width = fig.tone === 'sell' ? `${(ratio * 100).toFixed(2)}%` : '0%';
      buyBar.style.width = fig.tone === 'buy' ? `${(ratio * 100).toFixed(2)}%` : '0%';
      const track = el('span', { class: 'gf-track' },
        el('span', { class: 'gf-half gf-left' }, sellBar),
        el('span', { class: 'gf-half gf-right' }, buyBar),
      );
      track.setAttribute('aria-hidden', 'true');
      list.append(el('div', { class: 'gf-row', role: 'listitem' },
        el('span', { class: 'gf-name', textContent: hlName(band.key) }),
        track,
        el('span', { class: `gf-val gf-${fig.tone}${fig.bold ? ' gf-bold' : ''}`, textContent: fig.text }),
      ));
    }
    const when = `${clock(snap.res.asOf, true)} ${zoneName(snap.tz, snap.res.asOf)}`;
    stage.append(list, el('p', { class: 'panel-note gf-foot', textContent: `${when} · ${t('What each group did, not where price goes.')}` }));
  }
}
