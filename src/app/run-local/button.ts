import { el } from '../dom.ts';
import { t } from '../i18n.ts';
import { fitsIn, type StatusBar } from '../statusbar.ts';
import { togglePanel, type Panel } from '../ui.ts';
import { buildRunLocal } from './panel.ts';

/**
 * The status bar's Run locally button (Karl, 2026-12-04), the first of its buttons on a computer: the top bar is full on smaller screens, and
 * the status bar's right end is where the page's own settings already are. A drawn terminal and its word, or the terminal alone where the bar
 * is too short to show the word beside every status word at its longest (`StatusBar.widest`): measured when the layout changes (the window,
 * the fonts, the theme and frame, the language, the buttons beside it), never when the data does, so nothing in the bar moves while the page
 * runs ("nothing in the bar may move or resize when data changes"). Its panel is panel.ts.
 */
export class RunLocalButton {
  readonly root: HTMLButtonElement;
  #frame = 0;
  #panel: Panel | null = null;

  /**
   * `local` says whether a local server serves this page (asked once, at the start: the answer is in by the time anyone presses the button),
   * `openBackup` opens the Back up and restore panel by an anchor.
   */
  constructor(private bar: StatusBar, private local: Promise<boolean>, private openBackup: (anchor: HTMLElement) => void) {
    this.root = el('button', { type: 'button', class: 'run-local-btn', ariaLabel: t('Run locally'), tip: t('Set up or update the Bitcoin recorder on your computer.'), onclick: () => { void this.#toggle(); } },
      el('span', { class: 'run-local-word', textContent: t('Run locally') }));
    this.root.setAttribute('aria-haspopup', 'dialog');
    this.root.setAttribute('aria-expanded', 'false');
    const refit = (): void => { if (this.#frame) return; this.#frame = requestAnimationFrame(() => { this.#frame = 0; this.fit(); }); };
    addEventListener('resize', refit);
    void document.fonts?.ready.then(refit);
    new MutationObserver(refit).observe(document.documentElement, { attributes: true, attributeFilter: ['data-frame', 'data-theme', 'data-bar', 'data-layout', 'lang'] });
    // The buttons beside it (a theme's name, the units) change the room left; its own change comes back here and finds the same answer.
    new ResizeObserver(refit).observe(bar.controls);
  }

  /** Show the word where the bar has room for it at every status word's longest, else the terminal alone (its name stays its label and tip). */
  fit(): void {
    if (!this.root.isConnected) return;
    const controls = this.bar.controls.cloneNode(true) as HTMLElement;
    controls.querySelector('.run-local-btn')?.classList.remove('glyph');
    const need = this.bar.widest(controls);
    if (need <= 0) return;
    this.root.classList.toggle('glyph', !fitsIn(need, this.bar.root.getBoundingClientRect().width));
  }

  async #toggle(): Promise<void> {
    const local = await this.local;
    this.#panel = togglePanel(this.root, {
      title: local ? t('Your local copy') : t('Run locally'), width: 440, align: 'right',
      onClose: () => { this.#panel = null; this.root.setAttribute('aria-expanded', 'false'); },
    }, (_tools, body) => buildRunLocal(body, { local, openBackup: this.openBackup, reposition: () => this.#panel?.reposition() }));
    this.root.setAttribute('aria-expanded', String(this.#panel !== null));
  }
}
