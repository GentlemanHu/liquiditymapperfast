import { el } from './dom.ts';
import { togglePanel } from './ui.ts';
import { t } from './i18n.ts';

/**
 * "Install": offers to install the page as an app (its own window, an icon on the desktop or dock) when the browser says it can.
 * Chrome and Edge announce that with `beforeinstallprompt`, an event that can fire before the page has finished starting, so the
 * listener is registered when this module loads and the button picks the event up whenever it is built. Browsers that never fire it
 * (Safari, Firefox) get no button; the guide says how to install from their menus. An iPhone or iPad has no prompt at all, so there the
 * button opens a short explanation of Share, then Add to Home Screen. Nothing here needs a service worker: the page is
 * installable as it is, and a worker that cached the build could serve a stale one.
 */
interface InstallEvent extends Event { prompt?: () => Promise<void>; userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }> }

let pending: InstallEvent | null = null;
const listeners = new Set<() => void>();
const standalone = (): boolean => (typeof matchMedia === 'function' && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches)) || !!(typeof navigator !== 'undefined' && (navigator as Navigator & { standalone?: boolean }).standalone);

/** iOS and iPadOS, in any browser on them: all of them install a page through the Share menu, and none offers a prompt. */
const onIos = (): boolean => typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const manualInstall = (): boolean => onIos() && !standalone();

/**
 * Bespoke micro-app-tile icon for the mobile/iPad compact bar: a miniature rounded-square home-screen tile with a precision signal arrow
 * descending cleanly into the tile (`install-arrow`, animated on hover/press). Built with SVG DOM nodes so it inherits `currentColor`.
 */
function appTileIcon(): HTMLElement | SVGSVGElement {
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') return el('span', { class: 'install-svg' });
  const NS = 'http://www.w3.org/2000/svg';
  const node = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const svg = node('svg', { viewBox: '0 0 20 20', width: '16', height: '16', fill: 'none', 'aria-hidden': 'true', class: 'install-svg' });
  // Miniature app tile frame (open subtly at the top so the arrow enters cleanly into the tile).
  svg.append(
    node('path', { class: 'install-tile', d: 'M6.2 3.2H5.2A2.4 2.4 0 0 0 2.8 5.6v9.2a2.4 2.4 0 0 0 2.4 2.4h9.6a2.4 2.4 0 0 0 2.4-2.4V5.6a2.4 2.4 0 0 0-2.4-2.4h-1', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' }),
    // Soft dock floor inside the tile.
    node('path', { class: 'install-dock', d: 'M6.5 14.1h7', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', opacity: '0.55' }),
    // Precision descending arrow that glides down into the tile on tap/hover.
    node('path', { class: 'install-arrow', d: 'M10 2.4v8.2M7.1 8l2.9 2.9L12.9 8', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
  );
  return svg;
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); pending = event as InstallEvent; for (const listener of listeners) listener(); });
  window.addEventListener('appinstalled', () => { pending = null; for (const listener of listeners) listener(); });
}

export class InstallButton {
  readonly root: HTMLButtonElement;
  readonly #compact: boolean;

  constructor(options: { compact?: boolean } = {}) {
    this.#compact = options.compact === true;
    const tip = t('Install this page as an app: it opens in its own window, starts from your desktop or dock, and keeps the depth it has recorded. Free, nothing to sign up for.');
    if (this.#compact) {
      this.root = el('button', {
        type: 'button', class: 'install install-pill', ariaLabel: t('Install'), hidden: true, tip,
        onclick: () => { void this.#install(); },
      },
        el('span', { class: 'install-glyph', ariaHidden: 'true' }, appTileIcon()),
        el('span', { class: 'install-label', textContent: t('Install') }));
    } else {
      this.root = el('button', {
        type: 'button', class: 'install', textContent: t('Install'), hidden: true, tip,
        onclick: () => { void this.#install(); },
      });
    }
    const sync = (): void => {
      this.root.hidden = this.#compact ? standalone() : (pending === null && !manualInstall()) || standalone();
    };
    listeners.add(sync); sync();
  }

  async #install(): Promise<void> {
    const event = pending;
    if (!event?.prompt) {
      if (manualInstall() || this.#compact) togglePanel(this.root, { title: t('Add to Home Screen'), width: 340, align: 'right' }, (_tools, body) => {
        if (manualInstall()) {
          body.append(
            el('p', { class: 'lead', textContent: t('On an iPhone or iPad the page is installed from the Share menu:') }),
            el('ol', { class: 'steps' },
              el('li', { textContent: t('Tap the Share button (the square with an arrow pointing up) in the browser\'s bar.') }),
              el('li', { textContent: t('Scroll the list and choose Add to Home Screen.') }),
              el('li', { textContent: t('Tap Add. It then opens full screen from its own icon, like an app.') })),
            el('p', { class: 'panel-note', textContent: t('Nothing is downloaded or signed up for: it is the same page.') }));
        } else {
          body.append(
            el('p', { class: 'lead', textContent: t('Install this page as an app: it opens in its own window, starts from your desktop or dock, and keeps the depth it has recorded. Free, nothing to sign up for.') }),
            el('ol', { class: 'steps' },
              el('li', { textContent: t('Tap the Share button (the square with an arrow pointing up) in the browser\'s bar.') }),
              el('li', { textContent: t('Scroll the list and choose Add to Home Screen.') }),
              el('li', { textContent: t('Tap Add. It then opens full screen from its own icon, like an app.') })),
            el('p', { class: 'panel-note', textContent: t('Nothing is downloaded or signed up for: it is the same page.') }));
        }
      });
      return;
    }
    pending = null;
    for (const listener of listeners) listener(); // the browser allows one prompt per event
    try { await event.prompt(); await event.userChoice; } catch { /* dismissed or blocked: the browser offers the event again later */ }
  }
}
