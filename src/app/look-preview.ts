/**
 * Nested-ShadowRoot Mini LiquidityMapperFast preview engine (frozen shared interface contract).
 * `miniature` worker implements the full real-component miniature, deterministic cached heatmap canvas,
 * 3 preview modes (`app` | `panel` | `states`), compact phone recomposition, and live FPS meter here.
 */
import type { LookSnapshot } from './look.ts';
import type { SurfaceMaterial } from './chrome-profile.ts';

export type PreviewMode = 'app' | 'panel' | 'states';

export interface LookPreviewOptions {
  /** Shared rewritten production stylesheet bundle (reused from parent Design Studio). */
  sheets: CSSStyleSheet[] | null;
  /** Raw rewritten stylesheet text fallback when `adoptedStyleSheets` is unavailable (e.g. FakeDOM tests). */
  css: string;
  /** Shared CSS token reset snippet applied to candidate ShadowRoot `:host`. */
  tokenResetCss: string;
  /** Initial layout attributes copied from documentElement (`lang`, `dir`, `layout`, `bar`). */
  initialCompact?: boolean;
}

export interface LookPreviewController {
  /** Outer host element mounted into Design Studio's right stage (contains nested ShadowRoot). */
  readonly host: HTMLElement;
  /** Apply candidate appearance strictly to the nested candidate scope without touching parent Studio or documentElement. */
  update(snapshot: LookSnapshot, material: SurfaceMaterial): void;
  /** Switch visible preview overlay mode (`app` default, `panel` floating settings, `states` open menu + 3x2 button matrix). */
  setMode(mode: PreviewMode): void;
  /** Update responsive narrow/phone layout state & re-measure canvas if resized. */
  setCompact(compact: boolean): void;
  /** Sync language/direction attributes from `documentElement`. */
  syncDocumentMeta(docEl: HTMLElement): void;
  /** Notify resize (called ONLY on open and window resize, never during hover). */
  resize(): void;
  /** Cleanly cancel rAF loops, detach listeners, and release offscreen caches. */
  destroy(): void;
}

export function createLookPreview(_opts: LookPreviewOptions): LookPreviewController {
  const host = document.createElement('div');
  host.className = 'ls-preview-host';
  return {
    host,
    update: () => {},
    setMode: () => {},
    setCompact: () => {},
    syncDocumentMeta: () => {},
    resize: () => {},
    destroy: () => {},
  };
}
