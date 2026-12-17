import test from 'node:test';
import assert from 'node:assert/strict';
import { createRunner, runScript, tableNumber } from '../src/app/script/lang/engine.ts';
import { analyze } from '../src/app/script/lang/analysis.ts';
import type { BarInputs } from '../src/app/script/inputs.ts';
import { MAX_TABLE_ROWS, MAX_TABLE_VALUES, TABLE_TEXT, type ScriptResult, type ScriptTable } from '../src/app/script/protocol.ts';
import { SCRIPT_API, exportFile, importText, readScript } from '../src/app/script/records.ts';
import { examples } from '../src/app/script/examples.ts';
import { sourcesWith } from '../src/app/script/lang/analysis.ts';
import { inPane, layoutTables, type TableAsk } from '../src/app/script/table.ts';

const MIN = 60_000;
function candles(closes: readonly number[], forming = false): BarInputs {
  const n = closes.length, close = Float64Array.from(closes);
  return {
    tf: MIN, time: Float64Array.from({ length: n }, (_, i) => i * MIN), open: close.slice(), high: close.map(c => c + 1), low: close.map(c => c - 1), close, volume: new Float64Array(n).fill(1),
    sources: { '': { vbuy: new Float64Array(n).fill(10), vsell: new Float64Array(n).fill(5), lbuy: new Float64Array(n), lsell: new Float64Array(n), markets: 1 } }, forming,
  };
}
const ok = (r: ScriptResult): Extract<ScriptResult, { ok: true }> => { assert.ok(r.ok, r.ok ? '' : JSON.stringify(r.error)); return r; };
const tableOf = (src: string, inputs = candles([1, 2, 3])): ScriptTable => { const r = ok(runScript('t', src, {}, inputs)); assert.ok(r.table, 'a table'); return r.table; };
const words = (t: ScriptTable): string[] => t.rows.map(r => r.map(c => c.text).join(' | '));

test('a table is what the newest candle writes: one row a call, in the order they run, and nothing from the candles before', () => {
  const t = tableOf('n = n + 1\ntable.columns("Long", "Short")\ntable.row("Candle", n, $price.close)\nfor (var i = 0; i < 2; i++) table.row("Same name", i)\nif (renderer.length == 2) table.row("Only then", 1)');
  assert.deepEqual(t.columns, ['Long', 'Short']);
  assert.deepEqual(words(t), ['Candle | 3 | 3', 'Same name | 0', 'Same name | 1']);
});

test('a cell is a number, a text, nothing, or a value with its colour', () => {
  const t = tableOf('table.row("a", 1234.5, "+4.0 R", NaN, null, {value: 2, color: theme.up}, {value: "x", color: "no such colour"})\ntable.row({value: "b", color: "red"}, true, Infinity, {colour: 3})\ntable.row("Heading")');
  assert.deepEqual(words(t), ['a | 1,234.5 | +4.0 R | – | – | 2 | x', 'b | true | – | –', 'Heading']);
  assert.ok(t.rows[0]![5]!.color); assert.equal(t.rows[0]![6]!.color, undefined, 'a colour that does not read is the page\'s'); assert.equal(t.rows[1]![0]!.color, 'rgb(255, 0, 0)');
});

test('a number is written so it reads: grouped, two decimals at most, millions short, three figures under one', () => {
  const say: [number, string][] = [[0, '0'], [-0, '0'], [6, '6'], [58.4, '58.4'], [58.456, '58.46'], [1250, '1,250'], [105432.5, '105,432.5'], [-42849.3, '−42,849.3'], [999_999.99, '999,999.99'], [1_250_000, '1.25M'], [-9_100_000, '−9.1M'], [2.5e9, '2.5B'], [3e12, '3T'], [0.075, '0.075'], [0.0042345, '0.00423'], [0.9999999, '1'], [NaN, '–'], [-Infinity, '–']];
  for (const [v, s] of say) assert.equal(tableNumber(v), s, String(v));
});

test('a live update writes the table again without running the closed candles again', () => {
  const run = createRunner('t', 'if ($price.close > 2) won = won + 1\ntable.row("Won", won)\nif ($price.close > 5) table.row("High")', {});
  assert.deepEqual(words(ok(run.run(candles([1, 3, 4, 6], true))).table!), ['Won | 3', 'High']);
  const again = ok(run.run(candles([1, 3, 4, 1], true)));
  assert.equal(run.startedAt, 3, 'only the candle under way ran');
  assert.deepEqual(words(again.table!), ['Won | 2'], 'a row it does not reach any more is gone');
});

test('the table is cut at its limits and says so; a text is cut in its cell', () => {
  const r = ok(runScript('t', `for (var i = 0; i < ${MAX_TABLE_ROWS + 5}; i++) table.row("r" + i, 1)`, {}, candles([1])));
  assert.equal(r.table!.rows.length, MAX_TABLE_ROWS); assert.deepEqual(r.warnings.map(w => w.code), ['table-cut']);
  const wide = ok(runScript('t', `table.row("r", ${Array.from({ length: MAX_TABLE_VALUES + 1 }, (_, k) => k).join(', ')})`, {}, candles([1])));
  assert.equal(wide.table!.rows[0]!.length, MAX_TABLE_VALUES + 1); assert.deepEqual(wide.warnings.map(w => w.code), ['table-cut']);
  assert.equal(tableOf('table.row("x".padStart(200), "two\\nlines")').rows[0]![0]!.text.length, 1, 'spaces are trimmed');
  assert.equal(tableOf('table.row("x".padStart(200, "y"), "two\\nlines")').rows[0]![0]!.text.length, TABLE_TEXT);
  assert.equal(tableOf('table.row("x", "two\\nlines")').rows[0]![1]!.text, 'two lines');
});

test('a place, a size or a colour asked of the table by name is said and does not stop the script', () => {
  const r = ok(runScript('t', 'table.row("a", 1, corner="top-right", color=red)', {}, candles([1])));
  assert.deepEqual(r.warnings, [{ code: 'table-argument', detail: 'corner' }, { code: 'table-argument', detail: 'color' }]);
  assert.deepEqual(words(r.table!), ['a | 1']);
  assert.deepEqual(analyze('table.width = 3').warnings, [{ code: 'unsupported-member', detail: 'table.width' }]);
});

test('a script with a table alone draws something, and is known to need no row of its own', () => {
  const a = analyze('table.row("a", 1)'); assert.deepEqual([a.table, a.draws], [true, false]);
  assert.deepEqual(ok(runScript('t', 'table.row("a", 1)', {}, candles([1]))).warnings, []);
  assert.deepEqual(ok(runScript('t', 'if (false) table.row("a", 1)', {}, candles([1]))).table, undefined);
  for (const src of ['line(1)\ntable.row("a")', '$price.color = "red"\ntable.row("a")']) assert.deepEqual([analyze(src).table, analyze(src).draws], [true, true]);
  assert.equal(analyze('line(1)').table, false);
});

test('a script written before tables keeps its own name of table', () => {
  for (const src of ['table = table + 1\nline(table)', 'var table = 3\nline(table)', 'function table(x) { return x }\nline(table(2))', 'Table = 1\nline(Table)']) {
    assert.equal(analyze(src).table, false, src);
    assert.equal(ok(runScript('t', src, {}, candles([1, 2]))).table, undefined);
  }
});

test('whether a table is folded is kept with its script; the language is at version 4', () => {
  assert.ok(SCRIPT_API >= 4);
  const r = readScript({ id: 'a', name: 'A', source: 'table.row("a")', folded: true })!;
  assert.equal(r.folded, true);
  const back = importText(exportFile([r]), 'x'); assert.ok('scripts' in back); assert.equal(back.scripts[0]!.folded, true);
  assert.equal('folded' in readScript({ name: 'A', source: 'x', folded: 'yes' })!, false);
});

test('the Recent moves example: windows the chart holds whole, the delta only where every candle of it is known', () => {
  const src = examples().find(e => e.key === 'recent-moves')!.source, closes = Array.from({ length: 300 }, (_, i) => 100 + i);
  const read = analyze(src), inputs = candles(closes), key = [...sourcesWith(read, {}).keys()].find(k => k)!;
  // Binance alone: what the other markets did is not in it, however little of it the page recorded.
  assert.equal(key, 'venue=binance/perp+binance/spot');
  inputs.sources[key] = candles(closes).sources['']!; inputs.sources['']!.vbuy.fill(1e9);
  const t = tableOf(src, inputs);
  // One-minute candles: an hour is 60 of them, four hours 240, a day more than there are.
  assert.deepEqual(words(t), ['1h | +17.70% | +$0K', '4h | +150.94% | +$1K']); assert.deepEqual(t.columns, ['Price', 'Binance delta']);
  inputs.sources[key]!.vbuy[200] = NaN;
  assert.deepEqual(words(tableOf(src, inputs)), ['1h | +17.70% | +$0K', '4h | +150.94% | –']);
  assert.deepEqual([read.table, read.draws], [true, false]);
});

const px = (text: string): number => text.length * 6;
const ask = (table: ScriptTable, id = 'a'): TableAsk => ({ id, name: `Script ${id}`, color: 'red', table });
const cells = (...rows: (string | [string, string])[][]): ScriptTable['rows'] => rows.map(r => r.map(c => typeof c === 'string' ? { text: c } : { text: c[0], color: c[1] }));

test('a table is laid out with the names left, the values right under their titles, and coloured as the script says', () => {
  const at = layoutTables(px, [ask({ columns: ['Long', 'Short'], rows: cells(['Won', ['4', 'green'], '2'], ['All of them']) })], { width: 380, height: 400 }, false);
  const find = (text: string): (typeof at.texts)[number] => at.texts.find(x => x.text === text)!;
  assert.equal(find('Long').x, find('4').x); assert.equal(find('Short').x, find('2').x); assert.equal(find('2').x, at.width);
  assert.deepEqual([find('Won').x, find('Won').ink, find('4').ink, find('2').ink, find('All of them').ink], [0, 'muted', 'green', 'text', 'text']);
  assert.equal(find('Script a'), undefined, 'one script: its name is on the line above');
});

test('what does not fit goes from the right and from the foot, and the table says how much', () => {
  const rows = cells(...Array.from({ length: 20 }, (_, k) => [`row ${k}`, 'aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc']));
  const at = layoutTables(px, [ask({ columns: [], rows })], { width: 200, height: 14 * 8 }, false);
  assert.ok(at.width <= 200 && at.height <= 14 * 8 + 8);
  assert.ok(at.texts.some(x => x.text === 'bbbbbbbbbb') && !at.texts.some(x => x.text === 'cccccccccc'));
  assert.equal(at.texts.at(-1)!.text, '+13 more rows · +1 more column');
  const long = layoutTables(px, [ask({ columns: [], rows: cells(['n'.repeat(48), 'v'.repeat(48)]) })], { width: 200, height: 200 }, false);
  assert.ok(long.width <= 200 && long.texts.every(x => px(x.text) <= 200));
});

test('several tables share the height, each under its script\'s name; a room too small shows none', () => {
  const t = (n: number): ScriptTable => ({ columns: [], rows: cells(...Array.from({ length: n }, (_, k) => [`r${k}`, '1'])) });
  const at = layoutTables(px, [ask(t(30), 'a'), ask(t(2), 'b')], { width: 300, height: 14 * 12 }, true);
  assert.deepEqual(at.texts.filter(x => x.text.startsWith('Script')).map(x => x.text), ['Script a', 'Script b']);
  assert.ok(at.texts.some(x => x.text === 'r1' && x.y > at.texts.find(y => y.text === 'Script b')!.y), 'the second is whole');
  assert.ok(at.height <= 14 * 12 + 2 * 8);
  assert.deepEqual([layoutTables(px, [ask(t(3))], { width: 40, height: 400 }, false).height, layoutTables(px, [ask(t(3))], { width: 300, height: 10 }, false).height], [0, 0]);
});

test('a figure a digit shorter does not move the columns; another table does', () => {
  const held = new Map<string, number[]>(), width = (v: string): number => layoutTables(px, [ask({ columns: [], rows: cells(['name', v]) })], { width: 380, height: 200 }, false, held).width;
  const wide = width('1,000'); assert.equal(width('999'), wide); assert.ok(width('10,000,000') > wide); assert.ok(width('1') < wide, 'much shorter: laid out again');
});

test('a script that draws a table alone has no row under the map', () => {
  assert.equal(inPane('pane', analyze('table.row("a", 1)')), false); assert.equal(inPane('pane', analyze('line(1)\ntable.row("a", 1)')), true);
  assert.equal(inPane('pane', null), true); assert.equal(inPane('map', analyze('line(1)')), false);
});
