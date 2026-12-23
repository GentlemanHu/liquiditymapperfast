import type { Explanation } from '../help.ts';
import { t } from '../i18n.ts';
import { ARGUS, kindShort, neverSays } from './argus-words.ts';

/** What Argus is, behind the "?" at its name: for the members of its plan alone, so its words come with its code (help.ts `HELP` is in everyone's). */
export const argusHelp = (): Explanation => ({
  title: ARGUS, guide: 'argus',
  tip: t('Argus warns when the next hour is likely to move more than the last one.'),
  body: [`${neverSays()} ${t('It is a warning, not a promise: some hours stay calm all the same.')}`],
  rows: [[kindShort('bigger'), t('The next hour moves clearly more than the last one.')], [kindShort('wakes'), t('An unusually big hour after a calm one.')], [kindShort('storm'), t('One of the biggest hours of the last weeks.')]],
});
