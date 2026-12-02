/**
 * Plus through Patreon (the tiers, `PLUS_TIERS`, contract of 2026-12-02). "Log in with Patreon" (the Plus panel, the presentation's access card,
 * the Plus page) sends the browser to the Plus Worker, `<PLUS_API>/patreon/start?return=<this address without its fragment>`, which sends it to
 * Patreon and back here with a one-time claim in the fragment (`#plus-claim=<code>`), or `#plus-patreon=denied` when the visitor said no
 * (`#plus-patreon=error` when the Worker could not finish). Always the Worker's own host (`PLUS_API`, plus.liquiditymapper.com, never a stand-in
 * named in the address): the Worker binds the login to this browser by a cookie of its own (HttpOnly, SameSite=Lax) that the start sets and the
 * callback and the claim require, so the claim is sent with this site's cookies (`claimPost`) to the same host, and lives 120 s.
 *
 * As the page loads it reads that fragment once and takes it out of the address at once (`history.replaceState`: a reload, a bookmark or a
 * copied address never carries it). It is taken only by the tab that started the login (the login-forcing defence: the press marks this tab in
 * `sessionStorage` for 15 minutes, `PATREON_STARTED`, and the way back uses the mark up); a fragment no login of this tab asked for is dropped
 * without a word. The claim is then traded for a key and a pass (`POST <PLUS_API>/patreon/claim {code}`, the Worker's grant, as a gift key's), kept
 * exactly as a key typed in is kept (`Plus.acceptIf`, once this tab's Plus database has settled). The Worker gives one stable key per Patreon
 * account, so every login, on every device, gives the same key; a claim whose pass carries no Plus level is said ("no Plus tier on this Patreon
 * account") and nothing is kept.
 *
 * What came of it is held for the tab's life (`patreonOutcome`) and said in place, where the visitor looks: the Plus panel, the access card,
 * the Plus page's section. Nothing opens by itself (the owner's rule: Plus is shown only on the visitor's own click); the toolbar's Plus lamp
 * lights when Plus comes on.
 */
import { el } from '../dom.ts';
import { t } from '../i18n.ts';
import { PLUS_API, PLUS_ENT, plusTiers } from './config.ts';
import { entOf, errorOf, plus, readGrant, type Plus, type Post } from './pass.ts';
import { withTimeout } from './request-timeout.ts';
import { cannotHere, offlineText, onText } from './key.ts';
import { tierStanding, type TierStanding } from './tiers.ts';

/** The page's address as Patreon's login comes back to it: without its fragment (the Worker drops one anyway). */
export const returnAddress = (href: string): string => { const at = href.indexOf('#'); return at < 0 ? href : href.slice(0, at); };
/** Where "Log in with Patreon" sends the browser: the Plus Worker's start, told where to come back. */
export const patreonStartUrl = (api: string, href: string): string => `${api}/patreon/start?return=${encodeURIComponent(returnAddress(href))}`;

/**
 * What the fragment says on the way back from Patreon: a claim, the visitor's no, the Worker's failure (`failed`), a fragment of ours that is
 * none of these (`bad`), or nothing of ours.
 */
export type PatreonReturn = { kind: 'claim'; code: string } | { kind: 'denied' } | { kind: 'failed' } | { kind: 'bad' } | null;
const CLAIM = '#plus-claim=', SAID = '#plus-patreon=';
/** A claim's code as the Worker makes them (random bytes in base64url). */
const CODE = /^[A-Za-z0-9_-]{16,200}$/;
export function readReturn(hash: string): PatreonReturn {
  if (hash.startsWith(CLAIM)) { const code = hash.slice(CLAIM.length); return CODE.test(code) ? { kind: 'claim', code } : { kind: 'bad' }; }
  if (hash.startsWith(SAID)) return hash === `${SAID}denied` ? { kind: 'denied' } : hash === `${SAID}error` ? { kind: 'failed' } : { kind: 'bad' };
  return null;
}

/** Where a tab marks that it started a Patreon login: `sessionStorage`, this tab's alone, kept across the trip to Patreon and back. */
export const PATREON_STARTED = 'lmf.plus.patreon';
/** A way back is taken only this long after the login was started in this tab (a clock a minute behind still counts). */
const STARTED_FOR_MS = 15 * 60_000, CLOCK_BACK_MS = 60_000;
export type Session = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const session = (): Session | null => { try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; } };
/** This tab started a login at `now` (the press of "Log in with Patreon"). A browser that keeps nothing here takes no way back. */
function markStarted(store: Session | null, now: number): void { try { store?.setItem(PATREON_STARTED, String(now)); } catch { /* not kept: no claim is taken */ } }
/** Whether this tab started a login within the last 15 minutes; the mark is used up either way. */
function startedHere(store: Session | null, now: number): boolean {
  if (!store) return false;
  let at = Number.NaN;
  try { at = Number(store.getItem(PATREON_STARTED)); store.removeItem(PATREON_STARTED); } catch { return false; }
  return Number.isFinite(at) && at > 0 && now - at >= -CLOCK_BACK_MS && now - at <= STARTED_FOR_MS;
}

/** The address and the history the return is read from and taken out of (the browser's, or a test's). */
export interface ReturnHost { location: Pick<Location, 'hash' | 'pathname' | 'search'>; history: Pick<History, 'replaceState' | 'state'> }
let taken = false;
/**
 * The return, read once per page: a fragment of ours is taken out of the address at once, whatever it says (the rest of the address kept, the
 * history entry replaced, not added); any other fragment (`#guide/…`) is left alone. Null after the first call, and when nothing of ours is there.
 */
export function takeReturn(host: ReturnHost): PatreonReturn {
  if (taken) return null;
  taken = true;
  const said = readReturn(host.location.hash);
  if (said) { try { host.history.replaceState(host.history.state, '', `${host.location.pathname}${host.location.search}`); } catch { /* the address keeps it; it is read once all the same */ } }
  return said;
}
/** For tests: the next `takeReturn` reads the address again. */
export function resetReturnForTests(): void { taken = false; }

/** What a claim came to: being finished, Plus on (and whether the browser keeps it), no Plus tier on the account, the visitor's no, or why not. */
export type PatreonOutcome = { kind: 'claiming' } | { kind: 'ok'; kept: boolean } | { kind: 'none' } | { kind: 'denied' } | { kind: 'error'; text: string };

/**
 * The Worker's answer to a claim, checked as a gift key's grant is (`readGrant`: the pass, the paid end, whether it renews, the server's clock),
 * with the key it gives (shaped as a key typed in) and the level the pass itself carries: what every Plus check reads, never the answer's word
 * beside it.
 */
export interface Claimed { key: string; pass: string; ent: number; until: number; renews?: boolean; now?: number }
export function readClaim(raw: unknown): Claimed | null {
  const grant = readGrant(raw);
  if (!grant?.key || /\s/.test(grant.key)) return null;
  return { key: grant.key, pass: grant.pass, ent: entOf(grant.pass), until: grant.until, ...(grant.renews !== undefined ? { renews: grant.renews } : {}), ...(grant.now !== undefined ? { now: grant.now } : {}) };
}
/**
 * The claim's request: as `webPost` (JSON, never cached, given up after 20 s) but with this site's cookies for the Plus server (`credentials:
 * 'include'`): the Worker's login cookie on plus.liquiditymapper.com binds the claim to the browser that started the login, and a request from
 * liquiditymapper.com is of the same site, so its SameSite=Lax cookie goes. Every other request to the Plus server stays without them.
 */
export const claimPost: Post = (url, body, given) => withTimeout(async signal => {
  const answer = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', credentials: 'include', signal });
  let parsed: unknown = null;
  try { parsed = await answer.json(); } catch (error) { if (signal.aborted) throw signal.reason ?? error; /* an answer without a JSON body says enough with its status */ }
  const wait = Number(answer.headers.get('retry-after'));
  return { status: answer.status, body: parsed, ...(Number.isFinite(wait) && wait > 0 ? { retryAfter: wait } : {}) };
}, given);
/** The level the answer states (`ent`), for an answer without a key: 0 says the account has no Plus tier. */
const levelSaid = (body: unknown): number | null => { const e = body && typeof body === 'object' ? (body as { ent?: unknown }).ent : undefined; return typeof e === 'number' && Number.isFinite(e) ? e : null; };
const loginFailed = (): string => t('The Patreon login could not be finished. Log in again.');
/** A claim the Worker no longer knows (403 `invalid_claim`: used, unknown or past its 120 s), right after the way back: the login expired. */
const loginExpired = (): string => t('The Patreon login expired. Log in again.');

/** What `claimPatreon` may be given instead of the page's own: the server, its address (`PLUS_API` otherwise), the membership, who is told of payments settled, the wait. */
export interface ClaimDeps {
  post?: Post; api?: () => string;
  member?: Pick<Plus, 'acceptIf' | 'generation' | 'mode' | 'subscribe'> & Partial<Pick<Plus, 'capture'>>;
  /** The payments a key taken settled (the Plus page's records), as `activateKey` tells them. */
  settled?: (ids: readonly string[]) => void;
  /** How long a tab whose Plus database is still opening is waited for (ms). */
  wait?: number;
  /** The wait before the one retry the Worker's busy storage asks for (tests give their own). */
  pause?: (ms: number) => Promise<void>;
}
/** This tab's Plus database settled (its mode no longer `opening`), or `wait` ms passed: a claim is taken by a tab that can keep it. */
function settledMode(member: Pick<Plus, 'mode' | 'subscribe'>, wait: number): Promise<void> {
  if (member.mode !== 'opening') return Promise.resolve();
  return new Promise(resolve => {
    let off = (): void => {}, timer: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => { if (timer !== undefined) clearTimeout(timer); off(); resolve(); };
    off = member.subscribe(() => { if (member.mode !== 'opening') done(); });
    timer = setTimeout(done, wait);
  });
}
/**
 * Trade a claim for a key and a pass, as `activateKey` takes a key typed in: the membership captured when it is sent, the answer taken only for
 * that membership (`Plus.acceptIf`). Null where there is nothing to say (the membership changed meanwhile: another tab's key stands).
 */
export async function claimPatreon(code: string, deps: ClaimDeps = {}): Promise<PatreonOutcome | null> {
  const member = deps.member ?? plus();
  await settledMode(member, deps.wait ?? 10_000);
  const began = member.capture ? member.capture() : member.generation();
  const generation = typeof began === 'number' ? began : await began;
  if (generation === null) return { kind: 'error', text: cannotHere() };
  const ask = async (): Promise<Awaited<ReturnType<Post>> | null> => { try { return await (deps.post ?? claimPost)(`${deps.api?.() ?? PLUS_API}/patreon/claim`, { code }); } catch { return null; } };
  let answer = await ask();
  // The Worker's storage was busy (503 `storage`, Retry-After 5): asked once more after the wait it named, at most 10 s.
  if (answer?.status === 503 && errorOf(answer.body) === 'storage') {
    await (deps.pause ?? (ms => new Promise<void>(resolve => { setTimeout(resolve, ms); })))(Math.min(10, Math.max(1, answer.retryAfter ?? 5)) * 1_000);
    answer = await ask();
  }
  if (!answer || answer.status !== 200) {
    if (answer?.status === 429) return { kind: 'error', text: answer.retryAfter ? t('Too many tries. Try again in {n} min.', { n: Math.max(1, Math.ceil(answer.retryAfter / 60)) }) : t('Too many tries. Try again later.') };
    if (answer?.status === 403 && errorOf(answer.body) === 'invalid_claim') return { kind: 'error', text: loginExpired() };
    return { kind: 'error', text: loginFailed() };
  }
  const claimed = readClaim(answer.body);
  if (!claimed) return levelSaid(answer.body) === 0 ? { kind: 'none' } : { kind: 'error', text: loginFailed() };
  if (claimed.ent < PLUS_ENT) return { kind: 'none' };
  // The payments waiting when it was sent are settled with it, as with a key typed in (none in plain mode).
  const settle = typeof generation === 'number' ? [] : [...generation.waiting];
  const kept = await member.acceptIf(generation, { key: claimed.key, pass: claimed.pass, until: claimed.until, ...(claimed.renews !== undefined ? { renews: claimed.renews } : {}), ...(claimed.now !== undefined ? { now: claimed.now } : {}) }, settle);
  if (kept === 'refused') return { kind: 'error', text: cannotHere() };
  if (kept === 'stale') return null;
  if (kept === 'kept') deps.settled?.(settle);
  return { kind: 'ok', kept: kept === 'kept' };
}

let outcome: PatreonOutcome | null = null;
const listeners = new Set<() => void>();
/** What this tab's last Patreon login came to, or null (none, or nothing to say). */
export const patreonOutcome = (): PatreonOutcome | null => outcome;
/** Told whenever that changes (the panel, the access card and the Plus page draw it again). */
export function onPatreon(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
function setOutcome(next: PatreonOutcome | null): void { outcome = next; for (const listener of [...listeners]) listener(); }
/** For tests: no login in this tab. */
export function resetPatreonForTests(): void { outcome = null; taken = false; }

/**
 * The page loaded (main.ts, the Plus page): under the tiers the way back from Patreon is read once, its fragment taken out of the address at
 * once, and, where this tab started the login (`startedHere`), the claim traded for a key; a way back this tab did not ask for is dropped
 * without a word. Nothing is shown by itself: what came of it waits for the visitor to look (`patreonOutcome`). Off the tiers nothing is read
 * and the address is left as it is. The promise ends when the claim is answered (tests wait for it).
 */
export function takePatreonReturn(deps: ClaimDeps & { host?: ReturnHost; session?: Session | null; now?: () => number } = {}): Promise<void> {
  if (!plusTiers()) return Promise.resolve();
  const host = deps.host ?? (typeof location === 'undefined' || typeof history === 'undefined' ? null : { location, history });
  const said = host ? takeReturn(host) : null;
  if (!said) return Promise.resolve();
  // The login-forcing defence: a link carrying someone else's claim (or a made-up "denied") changes nothing and says nothing here.
  if (!startedHere(deps.session === undefined ? session() : deps.session, (deps.now ?? Date.now)())) return Promise.resolve();
  if (said.kind === 'denied') { setOutcome({ kind: 'denied' }); return Promise.resolve(); }
  if (said.kind === 'failed' || said.kind === 'bad') { setOutcome({ kind: 'error', text: loginFailed() }); return Promise.resolve(); }
  setOutcome({ kind: 'claiming' });
  return claimPatreon(said.code, deps).then(next => { setOutcome(next); }, () => { setOutcome({ kind: 'error', text: loginFailed() }); });
}

/**
 * "Log in with Patreon": this tab marked as the one that started it (`PATREON_STARTED`), then to the Worker's start, which sends the browser to
 * Patreon and back here. Only ever on the visitor's own press.
 */
export function startPatreon(go: (url: string) => void = url => { location.assign(url); }, href: string = location.href, api: string = PLUS_API, store: Session | null = session(), now: number = Date.now()): void {
  setOutcome(null);
  markStarted(store, now);
  go(patreonStartUrl(api, href));
}

/** What the login says and offers. */
export interface PatreonView {
  /** Where the membership stands under the tiers: its tone and words, or null (no key: nothing to say). */
  status: { tone: 'ok' | 'checking' | 'error' | 'plain'; text: string } | null;
  /** What this tab's last login came to (being finished, cancelled, no Plus tier, why not), or null. */
  said: { tone: 'checking' | 'error' | 'plain'; text: string } | null;
  /** Whether "Log in with Patreon" is offered: not while Plus is on or being checked, nor while a login is being finished. */
  login: boolean;
}
/**
 * The login's view from where the membership stands (`tierStanding`: a key whose pass has no Plus level reads as no Plus) and the last login.
 * No date is said: Patreon does not tell how long a member has paid for, and the Worker's paid end is only the pass's (a day at most), so
 * "until tomorrow" would read as Plus ending tomorrow.
 */
export function patreonView(m: { standing: TierStanding; why: string; unverified: boolean }, last: PatreonOutcome | null): PatreonView {
  const status: PatreonView['status'] = m.standing === 'on' ? { tone: 'ok', text: onText(null) }
    : m.standing === 'below' ? { tone: 'plain', text: t('Your key no longer opens Plus.') }
      : m.standing === 'ended' ? { tone: 'plain', text: m.why === 'membership_ended' ? t('Your Patreon membership no longer includes Plus.') : t('Plus has ended in this browser. Everything free stays.') }
        : m.standing === 'checking' ? (m.unverified ? { tone: 'error', text: offlineText() } : { tone: 'checking', text: t('Checking Plus with the server…') })
          : null;
  const said: PatreonView['said'] = last?.kind === 'claiming' ? { tone: 'checking', text: t('Logging in with Patreon…') }
    : last?.kind === 'none' ? { tone: 'plain', text: t('No Plus tier on this Patreon account.') }
      : last?.kind === 'denied' ? { tone: 'plain', text: t('Patreon login cancelled.') }
        : last?.kind === 'error' ? { tone: 'error', text: last.text } : null;
  return { status, said, login: m.standing !== 'on' && m.standing !== 'checking' && last?.kind !== 'claiming' };
}
/** Where this browser stands under the tiers now: its membership and the level of its pass. */
export const patreonStanding = (member: Pick<Plus, 'state' | 'pass'> = plus()): TierStanding => tierStanding(member.state, entOf(member.pass()));
/** The login's view for this browser now (the membership's fields a test's stand-in lacks read as none). */
export function patreonNow(member: Pick<Plus, 'state' | 'pass'> & Partial<Pick<Plus, 'why' | 'unverified'>> = plus()): PatreonView {
  return patreonView({ standing: patreonStanding(member), why: member.why ?? '', unverified: member.unverified ?? false }, outcome);
}

/**
 * The login drawn from its view: the standing and what the last login came to, each a status line, and "Log in with Patreon" (its `data-focus`
 * lets a panel drawn again give the keyboard back to it; `id` does the same on the Plus page). No key field, no price.
 */
export function patreonBox(view: PatreonView, o: { start?: () => void; id?: string } = {}): HTMLElement {
  const line = (p: { tone: string; text: string }, cls: string): HTMLElement => el('p', { class: `${cls} ${p.tone}`, role: 'status' },
    ...(p.tone === 'checking' ? [el('span', { class: 'spin', ariaHidden: 'true' })] : p.tone === 'plain' ? [] : [el('span', { class: 'pt-mark', ariaHidden: 'true' })]),
    el('span', { textContent: p.text }));
  const parts: HTMLElement[] = [];
  if (view.status) parts.push(line(view.status, 'pt-status'));
  if (view.said) parts.push(line(view.said, 'pt-said'));
  if (view.login) {
    const go = el('button', { type: 'button', class: 'pt-login', textContent: t('Log in with Patreon'), onclick: () => { (o.start ?? (() => { startPatreon(); }))(); } });
    go.dataset.focus = 'pt-login';
    if (o.id) go.id = o.id;
    parts.push(go);
  }
  return el('div', { class: 'pt-box' }, ...parts);
}
