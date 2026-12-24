import { el } from '../dom.ts';
import { explain, type Explanation } from '../help.ts';
import { t } from '../i18n.ts';
import { lazy } from '../lazy.ts';
import { switchRow, togglePanel, type Panel } from '../ui.ts';
import { SKIRON } from './skiron-chart.ts';

/**
 * Skiron's split button in the Plus deck, its lamp lit while the block of the next hour shows, and the panel its key and the legend's "?" open: the
 * switch, then what the map says, a figure that shows it, how to read it and what it never says.
 */
/** What it is, in one sentence: the button's tooltip and the panel's lead. */
export const skironTip = (): string => t('Where forced buying and forced selling would land in the next 60 minutes, if any come: a map of shares by price, new every minute.');

/** The moving figure, the Guide's own (play, pause, scrub; at its end with reduced motion), loaded with the Guide's words as the panel opens. */
function figure(): HTMLElement {
  const slot = el('div', { class: 'help-guide-fig skiron-fig' });
  void lazy(() => import('../guide/guide.ts')).then(async m => {
    if (!m) { slot.remove(); return; }
    const made = await m.guideFigure('skiron'); slot.append(made.root);
    const gone = new IntersectionObserver(() => { if (!slot.isConnected) { made.dispose(); gone.disconnect(); } });
    gone.observe(slot);
  });
  return slot;
}
const topic = (): Explanation => ({
  title: SKIRON, tip: skironTip(), body: [], guide: 'skiron',
  sections: [
    { id: 'says', title: t('What the block says'), figure, text: [
      t('Each bar is a step of a quarter of a percent in price; zoomed out, steps are joined. The longer a bar, the larger the share of the forced trades that would land there.'),
      t('Forced buying is short positions being closed, next to the price axis. Forced selling is long positions being closed, to its left. The two shares at the top and at the foot make 100 % together.')] },
    { id: 'read', title: t('How to read it'), text: [
      t('Look for the price where a bar stands out, and at which side it is on. Then watch whether the price goes there: that is where a move would close positions by force.'),
      t('With Skiron as the heat map, the maps written down at the start of each past hour stand behind the candles, with the liquidations that came after on top. Point at a step to compare the two.')] },
    { id: 'never', title: t('What it never says'), text: [
      t('Whether liquidations come at all, how large they would be, or where the price goes. In many hours few or none come, and the map simply expires.')] },
  ],
});

export interface SkironToggle { readonly root: HTMLElement; open(from: HTMLElement): void; sync(): void }
/** `shown`: whether the block stands on the chart, by the switch or because the hourly maps are the heat map, which it always goes with (`always`). */
export function createSkironToggle(o: { on: () => boolean; always: () => boolean; set: (on: boolean) => void }): SkironToggle {
  const main = el('button', { type: 'button', class: 'led-btn skiron-btn', textContent: SKIRON });
  const keyLabel = `${t('Settings')}: ${SKIRON}`, key = el('button', { type: 'button', class: 'split-cfg', ariaLabel: keyLabel, tip: keyLabel });
  const root = el('span', { class: 'split skiron-split' }, main, key);
  let panel: Panel | null = null;
  const always = (): string => t('Shown with Skiron\'s hourly maps: the block of the next hour goes with them.');
  const build = (_tools: HTMLElement, body: HTMLElement): void => {
    const row = switchRow(t('Show the next hour'), o.always() ? always() : t('The block right of the newest candle, over any heat map.'), o.on() || o.always(), on => { o.set(on); });
    row.querySelector('input')!.disabled = o.always();
    body.append(row); explain(body, topic());
  };
  const open = (from: HTMLElement): void => { panel = togglePanel(from, { title: SKIRON, width: 360, align: 'left', onClose: () => { panel = null; } }, build); };
  main.onclick = () => { if (!o.always()) o.set(!o.on()); };
  key.onclick = () => { open(key); };
  const sync = (): void => {
    const lit = o.on() || o.always(), state = lit ? 'on' : 'off';
    if (main.dataset.state !== state) main.dataset.state = state;
    main.setAttribute('aria-pressed', String(lit)); main.setAttribute('aria-disabled', String(o.always()));
    main.dataset.tip = o.always() ? always() : skironTip();
    const box = panel?.body.querySelector<HTMLInputElement>('.field input'); if (box) { box.checked = lit; box.disabled = o.always(); }
  };
  sync();
  return { root, open, sync };
}
