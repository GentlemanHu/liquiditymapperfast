import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { COLUMN_MIN_PX, columnAlpha, paintColumn } from '../src/app/panes/column-read.ts';

/** A canvas that keeps what was filled, with the strength it was filled at. */
const canvas = () => {
  const fills: { x: number; y: number; w: number; h: number; a: number; c: string }[] = [];
  const ctx = { globalAlpha: 1, fillStyle: '', save() {}, restore() { this.globalAlpha = 1; }, fillRect(x: number, y: number, w: number, h: number) { fills.push({ x, y, w, h, a: this.globalAlpha, c: this.fillStyle }); } };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills };
};
const dark = { text: '#eee', dark: true }, light = { text: '#111', dark: false };

test('the column read is shaded from top to bottom in the text colour, cut to the plot', () => {
  const { ctx, fills } = canvas();
  assert.equal(paintColumn(ctx, dark, 100.4, 130.2, 500, 0, 80), true);
  assert.equal(paintColumn(ctx, dark, -20, 12, 500, 0, 80), true);
  assert.equal(paintColumn(ctx, dark, 490, 530, 500, 10, 60), true);
  assert.deepEqual(fills.map(({ x, y, w, h, c }) => [x, y, w, h, c]), [[100, 0, 30, 80, '#eee'], [0, 0, 12, 80, '#eee'], [490, 10, 10, 50, '#eee']]);
  assert.equal(paintColumn(ctx, dark, 510, 540, 500, 0, 80), false, 'past the plot there is nothing to shade');
  assert.equal(paintColumn(ctx, dark, 100, 130, 500, 80, 80), false, 'nor in a pane of no height');
});

test('a column narrower than three pixels keeps the dashed line alone, and a narrow one is shaded more than a wide one', () => {
  const { ctx, fills } = canvas();
  assert.equal(paintColumn(ctx, dark, 100, 100 + COLUMN_MIN_PX - 0.1, 500, 0, 80), false);
  assert.equal(paintColumn(ctx, dark, 100, NaN, 500, 0, 80), false);
  assert.equal(fills.length, 0);
  assert.equal(paintColumn(ctx, dark, 100, 100 + COLUMN_MIN_PX, 500, 0, 80), true);
  for (const p of [dark, light]) {
    assert.ok(columnAlpha(4, p.dark) > columnAlpha(15, p.dark) && columnAlpha(15, p.dark) > columnAlpha(60, p.dark));
    assert.equal(columnAlpha(60, p.dark), columnAlpha(400, p.dark));
    assert.ok(columnAlpha(3, p.dark) <= 0.2, 'what the column holds is read through the shade');
  }
});

/** The panes are canvas classes: their wiring is read from the source, as the map's boxes' is (app-hover-rows.test.mts). */
const source = (file: string): string => readFileSync(new URL(`../../../src/app/panes/${file}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
test('every pane drawn in columns says which one its figures are of, and the shade goes on before the replay\'s mask', () => {
  const lower = source('lower-panes.ts');
  assert.match(lower, /this\.draw\(\); this\.#paintRead\(\); this\.#replayMask\(\);/);
  const pane = (name: string): string => { const from = lower.indexOf(`export class ${name} extends TimePane`); assert.ok(from > 0, name); const to = lower.indexOf('\nexport class ', from + 10); return lower.slice(from, to < 0 ? undefined : to); };
  assert.equal(pane('OiPane').split('this.reads(').length - 1, 2, 'the bars, and the venues\' own history before them');
  assert.equal(pane('LtPane').split('this.reads(').length - 1, 1);
  assert.equal(source('delta-pane.ts').split('this.reads(shown.t, shown.t + tf)').length - 1, 2, 'the delta and NL/NS');
  assert.match(source('funding-pane.ts'), /if \(isForming\) this\.reads\(formStart, formEnd\); else if \(rowAtIdx >= 0\) this\.reads\(rowStart\(rows, rowAtIdx\), shownRow!\.t\)/);
  assert.match(source('script-pane.ts'), /this\.reads\(time\[i\]!, time\[i\]! \+ tf\)/);
  assert.match(source('ls-pane.ts'), /if \(bar\) this\.reads\(bar\.start, bar\.end\)/, 'Net exposure by PnL, whose bars are columns');
  for (const file of ['size-history-pane.ts', 'positions-pane.ts']) assert.match(source(file), /paintColumn\(ctx, p, /, file);
});
