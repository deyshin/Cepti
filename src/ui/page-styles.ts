import { overlayCss } from '@/overlay/styles';

/**
 * Styles for the extension's own pages (popup and options).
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
.popup .list { max-height: 330px; overflow-y: auto; overscroll-behavior: contain; padding: 2px; }
.bulk { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 8px; }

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
.page-foot .grow { flex: 1; min-width: 180px; }

a { color: var(--accent); }
body.root :focus-visible {
  outline: 3px solid var(--focus);
  outline-offset: 2px;
  border-radius: 4px;
}

@media (forced-colors: active) {
  details.group, .host-list li { border: 2px solid CanvasText; }
  body.root :focus-visible { outline-color: Highlight; }
}
`;

/** Applies the page styles. Called once by each extension page before it renders. */
export function adoptPageStyles(doc: Document): void {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(pageCss);
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
}
