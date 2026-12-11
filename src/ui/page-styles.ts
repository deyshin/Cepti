import { overlayCss } from '@/overlay/styles';

/**
 * Styles for the extension's own pages (the popup, with its help form, and options).
 *
 * They reuse the overlay's tokens and components (finding cards, buttons), so
 * a finding looks the same on the page, in the popup, and anywhere else. The
 * same accessibility rules apply: visible focus, 24px targets, both color
 * schemes, forced colors, no motion unless allowed.
 */
export const pageCss = /* css */ `
${overlayCss}

html { -webkit-text-size-adjust: 100%; }
body.root {
  margin: 0;
  min-width: 320px;
  background: var(--surface);
}
body.popup { width: 400px; }
body.options { max-width: 760px; margin: 0 auto; }

.page-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--border);
}
.page-head img { flex: none; width: 28px; height: 28px; }
.page-title { flex: 1; margin: 0; font-size: 18px; font-weight: 700; line-height: 1.3; }

.page-main { display: grid; gap: 18px; padding: 16px; }
.section-title { margin: 0 0 6px; font-size: 16px; font-weight: 700; line-height: 1.3; }
.status { margin: 0; font-weight: 600; }
.hint { margin: 4px 0 0; color: var(--text-muted); font-size: 13px; }
.prose { margin: 0 0 8px; max-width: 65ch; }

.page-main .list { margin-top: 10px; }

/* A checkbox with a title and an optional line of help under it. */
.check {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 6px 0;
}
.check input {
  flex: none;
  width: 24px;
  height: 24px;
  margin: 0;
  accent-color: var(--accent);
}
.check label { flex: 1; min-height: 24px; padding-top: 1px; cursor: pointer; }
.check .name { display: block; font-weight: 600; }
.check .desc { display: block; color: var(--text-muted); font-size: 13px; }

details.group {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 4px 12px;
}
details.group > summary {
  min-height: 32px;
  padding: 6px 0;
  font-weight: 700;
  cursor: pointer;
}
details.group[open] > summary { border-bottom: 1px solid var(--border); margin-bottom: 6px; }

.host-list { margin: 8px 0 0; padding: 0; list-style: none; display: grid; gap: 6px; }
.host-list li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 6px 6px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-alt);
}
.host-list code {
  flex: 1;
  font: 14px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  overflow-wrap: anywhere;
}

.page-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  border-top: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 13px;
}

/* ---- Toolbar popup --------------------------------------------------------- */

.popup .page-head { gap: 8px; padding: 6px 6px 6px 14px; }
.popup .page-head img { width: 24px; height: 24px; }
.popup .page-title { font-size: 16px; }
.popup .page-main { gap: 14px; padding: 12px 14px 14px; }
.status-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
.status-row .status { flex: 1 1 160px; }
.popup .list { margin-top: 10px; }
/* Cards are shorter here: the concern sits beside the title, and the less used actions read as text. */
.popup .item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 8px;
  padding: 10px 12px;
}
.popup .item > * { grid-column: 1 / -1; }
.popup .item > .item-title { grid-column: 1; font-size: 14px; }
.popup .item > .severity { grid-column: 2; grid-row: 1; margin: 0; }
.popup .explain { margin-top: 4px; }
.popup .excerpt { margin-top: 6px; }
.popup .item .actions { margin-top: 8px; gap: 4px; }
.popup .item .actions .btn:is([data-action="show"], [data-action="dismiss"]) {
  border-color: transparent;
  background: transparent;
  color: var(--accent);
  padding-inline: 8px;
}
.popup .item .actions .btn:is([data-action="show"], [data-action="dismiss"]):hover { background: var(--surface); }
.findings > .btn-quiet { margin-top: 6px; }
.help-entry { display: grid; gap: 6px; padding-top: 14px; border-top: 1px solid var(--border); }
/* In reach while a long list scrolls under it. main.ts keeps what has focus clear of it (scroll-padding). */
.popup .help-entry {
  position: sticky;
  bottom: 0;
  z-index: 1;
  margin: 0 -14px -14px;
  padding: 12px 14px 14px;
  background: var(--surface);
}
.help-entry > .btn { justify-self: start; }
.help-entry .hint { margin: 0; }
.recording-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.recording-row .status { flex: 1 1 200px; }
.popup .page-foot { justify-content: space-between; gap: 4px 12px; padding: 4px 6px 4px 14px; }
.popup .page-foot .check { padding: 4px 0; }

/* Buttons that read as text, for the less used actions. */
.btn-quiet { border-color: transparent; background: transparent; color: var(--accent); }
.btn-quiet:hover { background: var(--surface-alt); }
.btn-danger { border-color: var(--sev-high); background: var(--sev-high); color: var(--surface); }
.btn-large { min-height: 44px; padding: 10px 22px; font-size: 16px; }
a.btn { display: inline-flex; align-items: center; text-decoration: none; }

/* ---- "Report issue": the help form, in the popup ------------------------- */

.view-head { display: flex; align-items: center; gap: 4px; margin: -4px 0 0 -8px; }
.view-title { margin: 0; font-size: 16px; font-weight: 700; line-height: 1.3; }
.help-view .intro { margin: 0; }
.help-view form { display: grid; gap: 16px; }
.help-view .prose { max-width: none; margin: 0; }
.group { display: grid; gap: 4px; min-width: 0; margin: 0; padding: 0; border: 0; }
.group > legend { padding: 0; }
.legend { margin-bottom: 2px; font-weight: 700; }
.field { display: grid; gap: 4px; }
.label { font-weight: 700; }
.input {
  width: 100%;
  min-height: 36px;
  padding: 6px 10px;
  border: 2px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font: inherit;
}
textarea.input { resize: vertical; }
.input[aria-invalid="true"] { border-color: var(--sev-high); border-width: 3px; }
.error { margin: 0; color: var(--sev-high); font-weight: 700; }
.error-summary,
.alert {
  display: grid;
  gap: 8px;
  padding: 12px 14px;
  border: 3px solid var(--sev-high);
  border-radius: 10px;
  background: var(--surface);
}
.error-summary ul { margin: 0; padding-left: 20px; }
.error-summary a { color: var(--sev-high); font-weight: 700; }
.subtitle { margin: 0; font-size: 15px; font-weight: 700; }
.help-view .actions { margin: 4px 0 0; }
.rec-dot {
  flex: none;
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 6px;
  border-radius: 999px;
  background: var(--sev-high);
}
#record-start { display: inline-flex; align-items: center; }
.preview {
  display: grid;
  gap: 8px;
  margin-top: 6px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-alt);
}
.preview video { width: 100%; max-height: 210px; border-radius: 6px; background: #000; }
.trim { display: grid; gap: 6px; margin: 0; padding: 0; border: 0; }
.trim legend { padding: 0; font-weight: 700; }
.range { display: grid; grid-template-columns: 48px 1fr 44px; align-items: center; gap: 8px; }
.range input[type="range"] { width: 100%; height: 24px; margin: 0; accent-color: var(--accent); }
.range output { font-variant-numeric: tabular-nums; }
.picture-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  gap: 8px;
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}
.picture-list:empty { display: none; }
.picture-list li {
  display: grid;
  gap: 4px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
}
.picture-list img { width: 100%; height: 64px; object-fit: contain; background: var(--surface-alt); }
.personal { font-weight: 600; color: var(--text); }
.more-body { display: grid; gap: 14px; padding: 4px 0 12px; }
details.privacy { margin: 0; font-size: 13px; color: var(--text-muted); }
details.privacy > summary { min-height: 24px; padding: 2px 0; font-weight: 600; color: var(--text); cursor: pointer; }
details.privacy p { margin: 4px 0 0; }
.send-actions .btn-large { width: 100%; }
.discard { display: grid; justify-items: start; gap: 6px; }
.confirm { display: grid; gap: 6px; }
.sent {
  display: grid;
  gap: 10px;
  padding: 14px;
  border-left: 4px solid var(--success);
  border-radius: 4px;
  background: var(--surface-alt);
}
.sent .case { font-size: 18px; white-space: nowrap; }

a { color: var(--accent); }
body.root :focus-visible {
  outline: 3px solid var(--focus);
  outline-offset: 2px;
  border-radius: 4px;
}

@media (forced-colors: active) {
  details.group, .host-list li { border: 2px solid CanvasText; }
  .input, .preview, .error-summary, .alert, .picture-list li { border-color: CanvasText; }
  .input[aria-invalid="true"] { border-style: double; border-width: 4px; }
  .error, .error-summary a { color: CanvasText; }
  .help-entry { border-top-color: CanvasText; }
  .sent { border-left-color: CanvasText; }
  body.root :focus-visible { outline-color: Highlight; }
}
`;

/** Applies the page styles. Called once by each extension page before it renders. */
export function adoptPageStyles(doc: Document): void {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(pageCss);
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
}
