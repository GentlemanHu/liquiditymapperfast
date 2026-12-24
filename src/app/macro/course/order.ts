import { t } from '../../i18n.ts';

/**
 * The chapters in their order, in the parts the first page gathers them under, by names that never change. What a browser has kept, what a chapter remembers
 * of another one and what an indicator's card opens all go by the name; the number a chapter is called by is its place in here and nothing else, so that
 * one can be added or moved without a word changing anywhere.
 */
export const PARTS = [
  { name: () => t('The price alone'), of: ['heat', 'line'] },
  { name: () => t('What the coins cost'), of: ['loss', 'worst', 'half'] },
  { name: () => t('Coins that move'), of: ['fewer', 'wall'] },
  { name: () => t('All of it together'), of: ['lamps', 'hindsight'] },
] as const satisfies readonly { name: () => string; of: readonly string[] }[];
export type ChapterId = (typeof PARTS)[number]['of'][number];
export const ORDER: readonly ChapterId[] = PARTS.flatMap(p => [...p.of]);
/** The number a chapter is called by. */
export const place = (id: ChapterId): number => ORDER.indexOf(id) + 1;
export const isChapter = (id: unknown): id is ChapterId => (ORDER as readonly unknown[]).includes(id);
