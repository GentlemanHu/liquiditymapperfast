/**
 * The Data window's worker: it reads the recorded files one after another, writes them as CSV into a ZIP, and hands the ZIP's pieces to the page,
 * which saves each before the next is made. It also makes the sample the window shows. The page's pass is asked for before every file (a long
 * download outlives one) and kept nowhere.
 */
import { decodeHour, HOUR_MS } from '../browser/history-import.ts';
import { HEADERS, hourLines, levelsLines, readme, sampleStart, withNext, type Hour } from './csv.ts';
import { ZipTooLarge, ZipWriter } from './zip.ts';
import type { FromWorker, Job, SampleAsk, ToWorker } from './messages.ts';

const scope = globalThis as unknown as { onmessage: ((e: MessageEvent<ToWorker>) => void) | null; postMessage(message: FromWorker, transfer?: Transferable[]): void };
const DAY_MS = 86_400_000;
/** CSV is handed on in pieces of about this many characters. */
const PIECE = 1 << 20;
const RETRIES = 4;

let asks = 0;
const waiting = new Map<number, (value: string | null) => void>();
const ask = (message: { t: 'pass' } | { t: 'write'; bytes: Uint8Array }): Promise<string | null> => new Promise(resolve => {
  const id = ++asks;
  waiting.set(id, resolve);
  if (message.t === 'write') scope.postMessage({ ...message, id }, [message.bytes.buffer as ArrayBuffer]); else scope.postMessage({ ...message, id });
});

class Refused extends Error {}
class Unreachable extends Error {}
const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/** A file's answer, or null for one that is not there. Asked again while the server does not answer; a refusal is asked once more with a pass asked for again. */
async function read(url: string): Promise<Response | null> {
  let refused = false;
  for (let attempt = 0; ; attempt++) {
    try {
      const pass = await ask({ t: 'pass' }), answer = await fetch(url, { cache: 'no-store', ...(pass ? { headers: { authorization: `Bearer ${pass}` } } : {}) });
      if (answer.ok) return new Response(await answer.arrayBuffer());
      if (answer.status === 404) return null;
      if (answer.status === 403) { if (refused) throw new Refused(); refused = true; }
    } catch (error) { if (error instanceof Refused) throw error; }
    if (attempt >= RETRIES) throw new Unreachable();
    await pause(Math.min(15_000, 1_000 * 2 ** attempt));
  }
}
const readHour = async (url: string): Promise<Hour | null> => { const answer = await read(url); return answer && decodeHour(await answer.arrayBuffer()); };

const dayName = (t: number): string => new Date(t).toISOString().slice(0, 10);
async function writeLines(zip: ZipWriter, lines: Iterable<string>): Promise<void> {
  let text = '';
  for (const line of lines) { text += `${line}\n`; if (text.length >= PIECE) { await zip.write(text); text = ''; } }
  if (text) await zip.write(text);
}

async function download(job: Job): Promise<void> {
  const zip = new ZipWriter(async bytes => { await ask({ t: 'write', bytes: bytes.slice() }); });
  const missing: number[] = [], markets = job.markets && new Set(job.markets);
  const unit = job.edges ? DAY_MS : HOUR_MS, total = Math.round((job.to - job.from) / unit);
  let day = NaN, done = 0;
  // The file of the hour after the one being written is read meanwhile (`withNext`).
  let next: Promise<Hour | null> | null = null;
  for (let t = job.from; t < job.to; t += unit, done++) {
    if (Math.floor(t / DAY_MS) !== day) {
      day = Math.floor(t / DAY_MS);
      await zip.file(`${job.name}-${dayName(t)}.csv`);
      await zip.write(`${HEADERS[job.set].join(',')}\n`);
    }
    if (job.edges) {
      const answer = await read(job.url.replace('{}', dayName(t)));
      if (answer) await writeLines(zip, levelsLines(await answer.json(), job.edges)); else missing.push(t);
    } else {
      const at = (hour: number): string => job.url.replace('{}', String(hour));
      const own: Promise<Hour | null> = next ?? readHour(at(t));
      next = t + unit < job.last + HOUR_MS ? readHour(at(t + unit)) : Promise.resolve(null);
      next.catch(() => {});
      const hour = await own;
      if (!hour) missing.push(t);
      else await writeLines(zip, hourLines(job.set, withNext(hour, await next), { from: t, to: t + unit, markets }));
    }
    scope.postMessage({ t: 'progress', share: (done + 1) / total, bytes: zip.size });
  }
  await zip.file('README.txt');
  await zip.write(readme(job.set, job.coin, job.from, job.to, missing));
  await zip.finish();
  scope.postMessage({ t: 'done', missing: missing.length, bytes: zip.size });
}

/** The last sample's file, so another set or market of it needs no reading. */
let held: { url: string; hour: Hour | null; body: unknown } | null = null;

async function sample(a: SampleAsk): Promise<void> {
  if (held?.url !== a.url) {
    const answer = await fetch(a.url);
    if (!answer.ok) throw new Unreachable();
    held = a.edges ? { url: a.url, hour: null, body: await answer.json() } : { url: a.url, hour: decodeHour(await answer.arrayBuffer()), body: null };
  }
  const everything = { from: -Infinity, to: Infinity, markets: a.markets && new Set(a.markets) };
  const lines = held.hour ? [...hourLines(a.set, held.hour, everything)] : a.edges ? [...levelsLines(held.body, a.edges)] : [];
  const start = sampleStart(a.set, lines), head = HEADERS[a.set].join(',');
  let bytes = 0;
  for (const line of lines) bytes += line.length + 1;
  // How small the ZIP is, from a piece of it.
  const piece = lines.slice(start, start + 20_000).join('\n');
  let packed = 0;
  if (piece) packed = (await new Response(new Blob([piece]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()).byteLength;
  scope.postMessage({
    t: 'sample', id: a.id, rows: lines.slice(start, start + 6).map(l => l.split(',')), csv: `${[head, ...lines.slice(start, start + 1_000)].join('\n')}\n`,
    bytes, packed: piece ? Math.round(bytes * packed / piece.length) : 0,
  });
}

scope.onmessage = event => {
  const m = event.data;
  if (m.t === 'answer') { const resolve = waiting.get(m.id); waiting.delete(m.id); resolve?.(m.value); }
  else if (m.t === 'sample') sample(m).catch(() => scope.postMessage({ t: 'sample', id: m.id, rows: null, csv: '', bytes: 0, packed: 0 }));
  else download(m).catch((error: unknown) => scope.postMessage({ t: 'failed', why: error instanceof Refused ? 'refused' : error instanceof ZipTooLarge ? 'large' : 'lost' }));
};
