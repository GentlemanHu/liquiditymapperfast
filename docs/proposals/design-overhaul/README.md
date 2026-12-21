# LiquidityMapperFast — UI Design Overhaul & Classic '95 Dark Exploration

## Quick Morning Review

1. **Interactive Design Workbench (no build needed):** open [`studio.html`](./studio.html) directly in Chrome.
   - Press **`1`–`5`** to live-switch across all five cockpit design systems in real time:
     - `1` **Current (Baseline)** — today's Editor cockpit for direct A/B comparison.
     - `2` **Machined Cockpit** — modern precision overhaul (specular top-bevel keycaps, recessed LED jewel sockets, milled split-button chambers, architectural deck bays, rim-lit menus with left accent rail, elevated drawers, telemetry status bar).
     - `3` **Retro-Futurist '95** — Classic '95 crisp 2px pixel bevels & cobalt title bars fused with dark obsidian data wells, glowing recessed square LED jewels, modern tabular typography, and luminous latched detents.
     - `4` **Classic '95 Pure** — pixel-faithful 9-slice 1995 desktop bevels in both **Classic 95 Light** and the new **Classic 95 Dark**.
     - `5` **Neo-Workstation** — warm titanium-charcoal architectural 1px bevels, tungsten-amber & ice-teal lamps, sunken LCD status bays.
   - Click any split button's **left half** (toggles LED & live canvas overlay), **right end-cap** (opens draggable floating settings pop-up), **Theme button** (hover-previews palettes live), **Chart type** menu, **Venues / Coin** modal dialogs, or **right-click the heatmap** for the context menu.
   - Switch to **Component Lab** (with `1×` / `1.5×` / `2×` zoom) to inspect button states, split LEDs, menus, pop-ups, and live WCAG contrast ratios.
   - Switch to **Concept Renders (4)** to inspect the four high-resolution visual explorations (saved in `concepts/`).

2. **Real Implementation Branch (`feat/design-overhaul`):**
   - Checked out in `.tmp/design-overhaul` (leaving `master` and `8787`'s `dist/` untouched).
   - Implements **`Classic 95 Dark` (`classicdark`)** in `src/app/theme.ts` and complete dark-bevel 9-slice SVG pixel maps, scrollbars, tooltips, and Editor-frame **Machined Cockpit** micro-details in `src/app/chrome.css`.
   - Verified with Node's native test suite (`app-theme`, `app-css-has`, `app-i18n`, `app-i18n-packs`, `toolbar-*`, `app-bar-customize`, `app-cell-menu`, `ui-static-fallback`).
   - To preview the branch live on Windows `8787`, build from `.tmp/design-overhaul` in PowerShell (`npm run build:site`).

---

## Classic 95 Dark (`classicdark`) Colour & Bevel Architecture

| Token | Hex | Role |
| --- | --- | --- |
| `bg` / `panel` / `well` | `#101216` / `#161920` / `#0d0f13` | Deep obsidian CRT wells so heatmap, candles, and inputs stay crisp |
| `face` / `title` | `#262a33` | Anodized gunmetal-slate 1995 chassis surface (retains real 3D shadow headroom) |
| `edgeLit` / `hi` | `#687182` / `#424856` | Outer & inner top-left 2px bevel highlights |
| `lo` / outer shadow | `#0b0d10` / `#060709` | Inner & outer bottom-right crisp 2px shadows |
| `edge` | `#656e7e` | Steel outline (≥ 3.8:1 contrast against `panel`, passing WCAG 3:1 edge test) |
| `bar` / `barText` | `#153a7a` / `#f4f7ff` | Luminous Win95 cobalt-navy title bar & menu highlight (10.4:1 contrast) |
| `text` / `muted` | `#e6ebf5` / `#9ca6ba` | Phosphor ivory (≥ 11.9:1 on face) & technical pewter (≥ 5.9:1 on face) |
| `bid` / `ask` | `#22e39e` / `#ff5c6c` | Phosphor emerald-mint (also used for sunken checkbox ticks) & coral-crimson |
| `poc` / `vwap` | `#c48aff` / `#f2d95c` | Orchid-violet (also `plusTone`, >55° hue clearance) & phosphor gold |
| `--bv-tip` | `#221e13` / `#f6e7be` / `#8a7338` | Warm dark-amber CRT tooltip & hovercard (replaces harsh `#ffffe1` in dark mode) |

---

## Critique Brief for Astra 6.3 (Codex CLI)

When running the Astra 6.3 critique/design pass, focus evaluation on:
1. **Button & split-button ergonomics at cockpit density (22px height):** Does the `Machined Cockpit` specular keycap + recessed LED socket improve scannability across 40+ top-bar buttons, or does it add visual noise at 1366px (`zoom: 0.85`)?
2. **Retro-Futurist '95 vs. Classic '95 Pure:** Should `Classic 95 Dark` stay strictly pixel-authentic (checkboxes + dither) or adopt the Retro-Futurist hybrid's recessed square glowing LED jewels and subtle cobalt gradient title bars? Or should Retro-Futurist '95 become its own 5th `Frame` (`avionics` / `retro95`) alongside `bevel`?
3. **Menu & Pop-up polish:** Evaluate the 2px left accent rail, layered elevation shadows vs. hard 2px offset shadows, shortcut `<kbd>` badges, and floating panel headers in both dark and light themes (plus interaction with `data-material="glass"`).
4. **Edge cases in `chrome.css`:** Audit dark bevel contrast on disabled embossed buttons (`#6b7385` + `#0a0c10` shadow), active latched buttons (`button.on` dither + `--accent` bottom tick), phone compact sheets (`data-bar="compact"`), and custom themes copied from `classicdark`.
