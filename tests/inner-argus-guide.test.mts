// Argus in the Guide: its page is there for the members of its plan alone, and its moving figure fits its words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTIONS, bookOf, sectionsOf, sectionsShown, type Section } from '../src/app/guide/content.ts';
import { SCENES } from '../src/app/guide/figures.ts';
import { buildIndex, entriesOf, search } from '../src/app/guide/search.ts';
import { HELP } from '../src/app/help.ts';
import { argusHelp } from '../src/app/inner/argus-help.ts';

const ids = (sections: readonly Section[]): string[] => sections.map(s => s.id), PROMISES = /\bwill\b|\bsignal|accura|\bquiet\b|\bbuy\b|\bsell\b|\bprofit|\bcockpit\b/i;
const page = SECTIONS.find(s => s.id === 'argus')!, texts = page.blocks.flatMap(b => b.t === 'keys' ? b.rows.flat() : b.t === 'list' ? b.items : b.t === 'fig' ? [b.caption] : [b.text]);
interface Written { readonly text: string; readonly left: number; readonly right: number; readonly y: number; readonly size: number }
/** The words a figure writes, each with its box, on a canvas that measures half an em a letter (a digit and a bold one a little more). */
function written(w: number, u: number): Written[] {
  const out: Written[] = [], set: Record<string, unknown> = { font: '400 10px x', textAlign: 'left' }, size = (): number => Number(/(\d+(?:\.\d+)?)px/.exec(String(set.font))![1]), wide = (s: string): number => s.length * size() * (/^[67]00/.test(String(set.font)) ? 0.56 : 0.52);
  const g = new Proxy({}, {
    get: (_, key) => key === 'measureText' ? (s: string) => ({ width: wide(s) }) : key === 'fillText' ? (text: string, x: number, y: number) => { const n = wide(text), left = set.textAlign === 'right' ? x - n : set.textAlign === 'center' ? x - n / 2 : x; out.push({ text, left, right: left + n, y, size: size() }); } : set[String(key)] ?? (() => undefined),
    set: (_, key, value) => { set[String(key)] = value; return true; },
  }) as unknown as CanvasRenderingContext2D;
  SCENES.argus.draw(g, w, SCENES.argus.height, u, { bg: '#fff', panel: '#fff', text: '#000', muted: '#777', line: '#ddd', bid: '#00f', ask: '#f60', ui: '#26f', plus: '#8a3ffc', dark: false, lut: new Uint8Array(1024) }, null); return out;
}

test('its page is shown, listed, searched and counted for a membership that opens it, and for nobody else', () => {
  assert.ok(ids(sectionsShown(true, true)).includes('argus')); for (const shown of [sectionsShown(true), sectionsShown(true, false), sectionsShown(false), sectionsOf('live', true), sectionsOf('macro', true, true)]) assert.ok(!ids(shown).includes('argus'));
  assert.deepEqual(ids(sectionsShown(true, true)).filter(id => id !== 'argus'), ids(sectionsShown(true, false)), 'and changes nothing else'); assert.equal(bookOf('argus'), 'live');
  const found = (sections: readonly Section[]): string[] => search(buildIndex(entriesOf(sections)), 'argus').map(f => sections[f.section]!.id); assert.ok(!found(sectionsShown(true, false)).includes('argus')); assert.equal(found(sectionsShown(true, true))[0], 'argus');
});
test('nothing else in the Guide or behind a "?" names it, and its own "?" leads to its page', () => {
  assert.doesNotMatch(JSON.stringify(SECTIONS.filter(s => s !== page)), /argus/i); assert.doesNotMatch(JSON.stringify(HELP), /argus/i); assert.equal(argusHelp().guide, page.id);
  assert.ok(page.blocks.some(b => b.t === 'fig' && b.id === 'argus')); assert.ok(argusHelp().sections!.some(s => s.figure));
});
test('neither the page nor the figure promises anything or gives a direction', () => { for (const text of [page.title, ...texts, ...[0, 0.13, 0.3, 0.4, 0.5, 0.7, 0.8, 0.95].flatMap(u => written(600, u).map(s => s.text))]) assert.doesNotMatch(text, PROMISES, text); });
test('the figure\'s words keep to their room and to themselves, in a help panel, on a phone and in the Guide', () => {
  for (const w of [280, 318, 341, 640]) for (let u = 0; u <= 1; u += 0.01) {
    const all = written(w, u); for (const s of all) assert.ok(s.left >= 0 && s.right <= w && s.y > 0 && s.y < SCENES.argus.height, `${w} px, ${u.toFixed(2)}: "${s.text}" is cut off`);
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) assert.ok(a.right <= b.left || b.right <= a.left || Math.abs(a.y - b.y) >= (a.size + b.size) / 2 - 0.5, `${w} px, ${u.toFixed(2)}: "${a.text}" and "${b.text}" overlap`);
  }
});
test('it tells the three hours one after another, and rests with all of them', () => {
  const names = ['It rises', 'It falls', 'It stays calm'], seen = (u: number): string[] => names.filter(n => written(600, u).some(s => s.text === n)); assert.deepEqual([0.05, 0.2, 0.3, 0.5, 0.7].map(u => seen(u).length), [0, 0, 1, 2, 3]);
  const rest = written(600, SCENES.argus.rest).map(s => s.text); for (const n of names) assert.ok(rest.includes(n)); assert.deepEqual(rest.filter(s => / %$/.test(s)), ['0.4 %', '1.3 %', '1.3 %', '0.3 %']);
  assert.ok(!rest.some(s => /^\d+$/.test(s)), 'no minutes are left on the clock'); assert.ok(written(600, 0.14).some(s => s.text === '60')); assert.ok(written(600, 0.455).some(s => /^\d\d$/.test(s.text)), 'wound up again for the next');
});
