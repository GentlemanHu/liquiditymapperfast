import { plusTiers } from '../plus/config.ts';
import { plus, plusEnt } from '../plus/pass.ts';
import { RECORDED_COINS } from '../history-url.ts';
import type { SetId } from './csv.ts';

/** The level of a pass that opens the data downloads (the $100 tier; hlm-history's `ENT_DATA`, which is what keeps the older hours closed). */
export const DATA_ENT = 100;
/** Whether this browser's membership opens the data downloads: their buttons show only then. */
export const mayDownload = (): boolean => plusTiers() && plusEnt() >= DATA_ENT;
/** Whether a coin has a set: its book and the levels are BTC's alone. */
export const coinHas = (coin: string, set: SetId): boolean => RECORDED_COINS.includes(coin) && (coin === 'BTC' || (set !== 'book' && set !== 'levels'));
/** The pass a download is read with, or none. */
export const dataPass = (): string | null => mayDownload() ? plus().pass() : null;
