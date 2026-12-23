import './macro.css';
import { INDICATORS, indicator } from './catalog.ts';
import { loadChain, loadCost, loadPrices } from './load.ts';
import { MacroStore, isMacroCoin } from './state.ts';

/** The Macro view, fetched when it is first asked for (switch.ts). */
export { MacroPage } from './page.ts';

/**
 * Fetch what the view needs before it is asked for, the most needed first. For a page served from one's own computer: a browser asks such a
 * server six things at a time, and the live view's recordings keep it waiting for many seconds after the page opened.
 */
export async function warm(coin: string): Promise<void> {
  const c = isMacroCoin(coin) ? coin : 'BTC'; await Promise.all([loadPrices(c), c === 'BTC' ? loadCost('cost') : null]); if (c !== 'BTC') return;
  const { on, pins } = new MacroStore().state; for (const ids of [[...on, ...pins], INDICATORS.map(i => i.id)]) await Promise.all([...new Set(ids.flatMap(id => indicator(id)?.chain ?? []))].map(name => loadChain(name)));
}
