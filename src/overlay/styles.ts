import { BADGE, DARK, LIGHT, paletteDeclarations } from './tokens';

/**
 * Styles for the overlay's shadow root.
 *
 * Rules that keep it accessible and unbreakable:
 *  - px only: `rem` would follow the host page's root font size.
 *  - every interactive target is at least 24×24 CSS px (WCAG 2.5.8);
 *  - focus is always visible, with a two-color ring on parts that float over
 *    the page, because the page background is unknown;
 *  - no motion unless the user has no reduced-motion preference;
 *  - `prefers-color-scheme` and `forced-colors` are both honored;
 *  - severity is always written in words, never shown by color alone.
 */
export const overlayCss = /* css */ `
.root {
  ${paletteDeclarations(LIGHT)}
  --badge-fill: ${BADGE.fill};
  --badge-text: ${BADGE.text};
  --badge-ring: ${BADGE.ring};
  color-scheme: light;
  font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  color: var(--text);
  text-align: left;
  direction: ltr;
}
@media (prefers-color-scheme: dark) {
  .root {
    ${paletteDeclarations(DARK)}
    color-scheme: dark;
  }
}

*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }

button {
  font: inherit;
  color: inherit;
  margin: 0;
  cursor: pointer;
}

.vh {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

/* ---- Badges pinned to flagged elements ---------------------------------- */

.badge {
  position: fixed;
  top: 0;
  left: 0;
  width: 26px;
  height: 26px;
  padding: 0;
  display: grid;
  place-items: center;
  border: 2px solid var(--badge-ring);
  border-radius: 999px;
  background: var(--badge-fill);
  color: var(--badge-text);
  box-shadow: 0 0 0 1px var(--badge-fill);
  font-size: 13px;
  font-weight: 700;
  line-height: 1;
  pointer-events: auto;
}

/* Two-color focus ring: visible on light and dark page backgrounds alike. */
.badge:focus-visible,
.launcher:focus-visible {
  outline: 3px solid var(--badge-ring);
  outline-offset: 1px;
  box-shadow: 0 0 0 7px var(--badge-fill);
}

/* ---- Launcher ------------------------------------------------------------ */

.launcher {
  position: fixed;
  right: 16px;
  bottom: 16px;
  min-height: 44px;
  max-width: calc(100vw - 32px);
  padding: 8px 16px 8px 12px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: 2px solid var(--badge-ring);
  border-radius: 999px;
  background: var(--badge-fill);
  color: var(--badge-text);
  box-shadow: 0 0 0 1px var(--badge-fill), 0 6px 18px rgba(0, 0, 0, 0.35);
  font-weight: 600;
  pointer-events: auto;
}
.launcher svg { flex: none; }

/* ---- Side panel ---------------------------------------------------------- */

.panel {
  position: fixed;
  top: 12px;
  right: 12px;
  bottom: 12px;
  width: min(380px, calc(100vw - 24px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  color: var(--text);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
  pointer-events: auto;
}

.panel-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 14px 14px 10px 16px;
  border-bottom: 1px solid var(--border);
}
.panel-head-text { flex: 1; min-width: 0; }
.panel-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  line-height: 1.3;
}
.panel-intro {
  margin: 2px 0 0;
  color: var(--text-muted);
  font-size: 13px;
}

.panel-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 12px;
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 10px;
}

.item {
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-alt);
}
.item-title {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.3;
}
.num {
  flex: none;
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  display: inline-grid;
  place-items: center;
  border-radius: 999px;
  background: var(--badge-fill);
  color: var(--badge-text);
  border: 1px solid var(--badge-ring);
  font-size: 13px;
  line-height: 1;
}
.severity {
  margin: 6px 0 0;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
}
.sev-high { color: var(--sev-high); }
.sev-medium { color: var(--sev-medium); }
.sev-low { color: var(--sev-low); }
.explain { margin: 6px 0 0; }
.excerpt {
  margin: 8px 0 0;
  padding-left: 10px;
  border-left: 3px solid var(--border);
  color: var(--text-muted);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.state {
  margin: 8px 0 0;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--success);
  font-weight: 700;
}
.note {
  margin: 8px 0 0;
  color: var(--text-muted);
  font-size: 13px;
}
.actions {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.empty {
  margin: 8px 4px;
  color: var(--text-muted);
}

.panel-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px 12px;
  border-top: 1px solid var(--border);
}

/* ---- Buttons ------------------------------------------------------------- */

.btn {
  min-height: 32px;
  padding: 5px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
  text-align: center;
}
.btn-primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}
.btn[disabled],
.btn[aria-disabled="true"] {
  cursor: not-allowed;
  border-style: dashed;
  background: var(--surface-alt);
  color: var(--text-muted);
}
.btn-icon {
  flex: none;
  width: 32px;
  padding: 0;
  display: grid;
  place-items: center;
}
.spacer { flex: 1; }

.panel :focus-visible,
.banner :focus-visible {
  outline: 3px solid var(--focus);
  outline-offset: 2px;
}
.item-title:focus-visible,
.panel-title:focus-visible {
  border-radius: 4px;
}

/* ---- "Show on page" spotlight ------------------------------------------- */

.spotlight {
  position: fixed;
  top: 0;
  left: 0;
  border: 3px solid var(--badge-fill);
  border-radius: 6px;
  outline: 3px solid var(--badge-ring);
  box-shadow: 0 0 0 9999px rgba(16, 24, 40, 0.28);
  pointer-events: none;
}

/* ---- Lookalike-domain banner: a warning that never blocks the page ------- */

.banner {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  width: min(560px, calc(100vw - 24px));
  max-height: calc(100vh - 24px);
  overflow: auto;
  padding: 16px 18px;
  border: 2px solid var(--sev-high);
  border-radius: 14px;
  background: var(--surface);
  color: var(--text);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.4);
  pointer-events: auto;
}
.banner-title {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.3;
}
.banner-title svg { flex: none; color: var(--sev-high); }
.banner-message { margin: 8px 0 0; font-size: 15px; }
.banner-host {
  margin: 12px 0 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-alt);
  font: 15px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  overflow-wrap: anywhere;
}
.banner-note { margin: 12px 0 0; color: var(--text-muted); font-size: 13px; }
.banner-actions {
  margin-top: 14px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.banner .btn { min-height: 36px; padding: 6px 14px; }

/* ---- Report this page ---------------------------------------------------- */

.report {
  position: fixed;
  top: 12px;
  right: 12px;
  bottom: 12px;
  width: min(420px, calc(100vw - 24px));
  overflow-y: auto;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  color: var(--text);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
  pointer-events: auto;
}
.report-set { margin: 12px 0 0; padding: 0; border: 0; }
.report-set legend, .report-label { display: block; margin: 12px 0 4px; padding: 0; font-size: 14px; font-weight: 700; }
.opt { margin: 0; padding: 4px 0; display: flex; align-items: flex-start; gap: 8px; }
.opt input { flex: none; width: 24px; height: 24px; margin: 0; accent-color: var(--accent); }
.opt label { padding-top: 1px; }
.report textarea {
  width: 100%;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
  resize: vertical;
}
.report-preview {
  max-height: 220px;
  margin: 0;
  padding: 10px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-alt);
  font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  white-space: pre;
}
.report-thumb { display: block; max-width: 100%; max-height: 140px; margin: 6px 0 0; border: 1px solid var(--border); border-radius: 6px; }
.report .panel-foot { margin-top: 12px; padding: 12px 0 0; }
.report :focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.pick-box {
  position: fixed;
  top: 0;
  left: 0;
  border: 3px solid var(--badge-fill);
  outline: 3px solid var(--badge-ring);
  border-radius: 4px;
  pointer-events: none;
}
.pick-hint {
  position: fixed;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  width: min(560px, calc(100vw - 24px));
  margin: 0;
  padding: 10px 14px;
  border: 2px solid var(--badge-ring);
  border-radius: 10px;
  background: var(--badge-fill);
  color: var(--badge-text);
  font-weight: 600;
}

/* ---- Motion: only when the user has not asked for less ------------------- */

@media (prefers-reduced-motion: no-preference) {
  .panel { animation: slide-in 140ms ease-out; }
  .spotlight { animation: pulse 900ms ease-in-out 2; }
  @keyframes slide-in {
    from { opacity: 0; transform: translateX(12px); }
    to { opacity: 1; transform: none; }
  }
  @keyframes pulse {
    50% { box-shadow: 0 0 0 9999px rgba(16, 24, 40, 0.12); }
  }
}

/* ---- Windows High Contrast and other forced-colors modes ---------------- */

@media (forced-colors: active) {
  .badge, .launcher, .panel, .item, .btn, .banner, .num, .report, .pick-hint {
    border: 2px solid CanvasText;
    background: Canvas;
    color: CanvasText;
    box-shadow: none;
  }
  .btn-primary { border-color: Highlight; }
  .btn[disabled], .btn[aria-disabled="true"] { border-color: GrayText; color: GrayText; }
  .badge:focus-visible, .launcher:focus-visible,
  .panel :focus-visible, .banner :focus-visible {
    outline: 3px solid Highlight;
    box-shadow: none;
  }
  .spotlight, .pick-box { border-color: Highlight; outline: none; box-shadow: none; }
}
`;
