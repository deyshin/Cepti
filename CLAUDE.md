# Cepti — conventions for this repo

Browser add-on that detects deceptive UI ("dark patterns") on pages the user visits,
explains each finding in plain language, and offers one-click neutralizing fixes.
The edge is deceptive *behavior*, not classic malware or antivirus.

Built by a11ypract.org, an accessibility practice. **The product itself must pass WCAG 2.2 AA.**

## Hard rules

1. **One brand constant.** The product name lives only in `src/brand.ts` (`PRODUCT_NAME`).
   Never write it as a literal anywhere else under `src/` or in `wxt.config.ts`. Rule text
   uses the `{product}` placeholder. Internal ids (storage keys, attributes, element names)
   use the neutral namespace in `src/lib/ns.ts`, so a rename never touches stored data.
2. **Privacy.**
   - All detection on-device. No analytics, no telemetry.
   - **One way out to the network:** `src/help/client.ts`, called by the help form in the
     toolbar popup ("Show us where it hurts") only after the requester presses Send request.
     The popup loads that code only when the form opens (`src/entrypoints/popup/help-form.ts`).
     It talks to the
     practice's intake API in `src/rules/help.json`, and sends a recording to the one-time
     upload address that API returns, which must be on a host listed there. No cookies, no
     referrer. Nothing else may use the network: the linter and the end-to-end privacy tests
     check it.
   - Permissions are `storage` and `activeTab`, plus `tabCapture` and `offscreen` in Chromium
     builds (record or picture the tab the requester pressed the toolbar button on). Recording
     for reports is off by default. Recording for a help request runs only when asked, blurs the
     page's text fields before the first frame, records no sound, and keeps the recording in
     memory until it is sent or deleted, or its tab closes.
   - Never read or store typed input values. Never touch password fields.
     Button captions go through `buttonLabel()` in `src/lib/dom.ts`; nothing else reads `.value`,
     except the add-on's own forms: the report form's note and the help form (the user's own words).
   - Storage is `chrome.storage.local` only, with one exception: an unsent help request waits in
     `chrome.storage.session` (memory only, gone when the browser closes) while the popup is
     closed, per tab, and goes when it is sent or deleted or its tab closes. Only
     `src/help/session-drafts.ts` touches it.
   - The help feature is Chromium only. Its code must stay out of the Firefox and Safari builds:
     test `import.meta.env.HELP` right where it is needed (see `src/help/env.d.ts`).
3. **No remote code** (MV3). Detector rules ship as local JSON in `src/rules/`; code reads JSON.
4. **Tunables live in JSON, not code.** Regex lists, keyword lists, thresholds, explanation
   text, per-site selector overrides: all in `src/rules/*.json`.
5. **Dependencies.** Allowed: WXT, TypeScript, Vitest, Playwright, rrweb (later phase),
   plus their required peers, and `@types/node` (types for config files and end-to-end
   specs). **Ask before adding anything else.** ESLint was weighed and left out:
   `typescript-eslint` does not support TypeScript 7 yet.
6. **Never build page DOM from strings.** No `innerHTML`. Use `createElement` + `textContent`.

`npm run lint` enforces 1, 2, 3 and 6 mechanically (`scripts/lint-conventions.mjs`).
The same script keeps Node APIs out of `src/`.

## Stack

- Manifest V3. Chrome first, Firefox later. WXT, TypeScript strict.
- Vitest in **browser mode** (real Chromium through Playwright) for detectors against the
  static pages in `fixtures/`. Detectors need real layout and computed styles.
- Playwright for end-to-end: loads the built, unpacked extension and runs it on the fixtures.
- No backend of its own. Help requests go to the practice's intake API, which lives in the
  practice's site (`deyshin/A11yPract`): its contract is in `src/help/submission.ts` and
  `src/help/client.ts`.

## Layout

```
src/
  brand.ts                 the one product-name constant
  types.ts                 Finding, FixAction, Detector, Severity
  rules/*.json             all tunables; rules/index.ts validates and compiles them
  detectors/               one file per detector + index.ts registry
  fixes/                   applies and undoes FixActions
  overlay/                 shadow-DOM badges, side panel, lookalike banner, shared finding card
  content/controller.ts    runs detectors, re-runs on MutationObserver (debounced), drives the overlay
  report/                  "Report this page": redaction, page snapshot, report builder, download
  capture/                 recording: field blur, tab stream, VP8 encoder, WebM writer, trim
  help/                    "Show us where it hurts": the help form (panel.ts), its kept draft,
                           answers, form data, network client, and the background worker's
                           part (control.ts)
  lib/                     shared helpers (dom, color, selector, text, hostname, settings, messages)
  ui/                      shared pieces of the popup and options pages
  entrypoints/
    content/               content script: glue between the controller and extension APIs
    fields.content.ts      blurs text fields in every frame while a tab is recorded
    background/            service worker: badge count per tab, messaging, recording control
    popup/                 findings for the current tab, "Fix all", and the help form
                           (help-form.ts, loaded when the form opens)
    options/               settings page, with a switch per detector
    offscreen/             the recorder (reads the tab's frames, encodes them)
fixtures/*.html            one realistic specimen per detector + clean.html (zero findings),
                           and fields.html, the checkout page the help tests record
tests/unit/                Vitest (browser mode)
tests/e2e/                 Playwright with the extension loaded
site/                      the cepti.app one-pager (static, deployed by Vercel)
```

The spec's `content/`, `background/`, `popup/`, `options/` are WXT entrypoints, so they sit
under `src/entrypoints/`. Entrypoints stay thin: logic lives in modules that take their
dependencies as arguments, so it can be tested on a plain document without the extension.

## Detectors

Common interface (`src/types.ts`):

```ts
detect(root: Document): Finding[]
Finding = { id, detectorId, severity, elementSelector, plainExplanation, fix?: FixAction }
```

- One file per detector in `src/detectors/`. Each exports a factory
  `createXDetector(rules, env)` that returns a `Detector`.
- Deterministic heuristics only in Phase 1. No AI.
- Detectors are pure DOM code. They never import extension APIs. State they need
  (clock, persisted observations, which elements the user touched) arrives through `DetectorEnv`.
- Use `root.defaultView` for `getComputedStyle`. Never use `instanceof` on elements
  (tests run detectors on an iframe document, which is another realm). Use `tagName` / `matches()`.
- `FixAction` is plain data (it crosses the messaging boundary). `src/fixes/` applies it.
- Every fix is reversible. Never block page interaction. The lookalike banner is a
  non-modal warning the user can dismiss; it takes no focus and traps nothing.
- Explanation text: 6th–8th grade reading level, at most 2 sentences. A test checks both.

Phase 1 detectors: `prechecked`, `confirmshaming`, `countdown`, `scarcity`,
`renewal-terms`, `consent`, `choice`, `ad-label`, `reopen`, `autoplay`, `endless`, `badge`,
`lookalike`.

## Overlay UI rules

- Numbered badges pinned to flagged elements, plus a side panel listing findings.
- Fully keyboard operable, visible focus, proper ARIA: the panel is a `region` with a heading;
  badges are buttons with accessible names.
- Respect `prefers-reduced-motion`, `prefers-color-scheme`, and `forced-colors`. No color-only meaning.
- Shadow DOM, so page CSS cannot break it. Sizes in `px` (page `rem` is not ours).
- Target size at least 24×24 CSS px. Text contrast at least 4.5:1, UI parts at least 3:1.

## Fixtures and tests

- End-to-end help tests use `test.use({ allowCapture: true })`: Playwright cannot press the
  toolbar button, so the harness starts the browser with `--allowlisted-extension-id`, which
  lets this extension capture any tab. Leave it off everywhere else. The practice's website
  is played by Playwright routes (`standIn` in `tests/e2e/help.spec.ts`). Tests open the popup
  in a tab of its own (`popup.html?tabId=…`), where it never closes itself.

- `fixtures/<detector>.html`: one realistic specimen per detector, flashy like real offenders.
- `fixtures/clean.html`: honest look-alikes. Every detector must return zero findings on it.
- A new detector or rule needs: a fixture specimen, a unit test that finds it, and a
  clean-page case that proves the rule does not over-match.

## Commands

```
npm run dev          # WXT dev mode (Chrome)
npm run build        # production build to .output/chrome-mv3
npm run lint         # tsc (browser code, then Node-side files) + convention linter
npm test             # Vitest, browser mode
npm run test:e2e     # build, then Playwright with the extension loaded
npm run check        # all of the above
npm run fixtures     # serve fixtures/ on localhost for manual testing
npm run icons        # re-render public/icon/*.png, site/favicon.svg and site/og.png
DEON_DIST=../deon/dist npm run test:e2e   # also run Deon Bench (see README)
npm run build:safari # Safari build to .output/safari-mv3 (wrapping needs Xcode: docs/SAFARI.md)
```

## Sister project: Deon

Deon (https://deon.website, repo `deyshin/deon`) is a satire site full of deceptive design.
Its Lab is the blind test for these detectors: `tests/e2e/deon-lab.spec.ts` checks the
extension against Deon's manifest of right answers. When a detector changes, run the bench.
When Deon adds a specimen the detectors miss, that is a finding about the detectors, not
about the test: fix the rule (in `src/rules/*.json` where possible), do not special-case Deon.

## Things that have bitten us

- **A scripted `.click()` makes the browser fire a *trusted* `change` event.** So
  `event.isTrusted` on `change` does not mean a human did it. Only a trusted `click` counts
  as the user's choice, and the controller ignores input events while it is applying a fix
  (`asOurselves`).
- **The `style` attribute is updated lazily.** After `el.style.setProperty(…)`, calling
  `removeAttribute('style')` without reading the attribute first can leave `style=""`
  behind. Undo must leave no trace, so `setStyles` reads before it removes.
- **Climbing from a text node to an ancestor over-matches.** A price in a product card
  would get the whole card flagged for a claim in one badge. Use `findInnermostByText`.
- **An entry animation makes text invisible to `textContrast` for a moment** (opacity 0 is
  counted). Wait for the animation in tests.
- **Vite adds a module-preload polyfill that calls `fetch()`.** It is switched off in
  `wxt.config.ts`; an end-to-end test checks that only the help form's own script has a
  network API.
- **A raw U+FFFE in a content script stops the whole extension loading.** Chrome says the
  file "isn't UTF-8 encoded". rrweb's bundled code has one; `wxt.config.ts` writes such
  characters as escapes, and an end-to-end test checks for them.
- **Node's types reach `src/` too.** `@types/node` is there for the config files and
  `tests/e2e` (checked by `tsconfig.node.json`). But WXT's types import Vite's, which pull
  in Node's globals, so `process` or `Buffer` in extension code passes the type checker.
  The convention linter's `no-node-apis` rule catches it instead.
- **Tab capture with only maximum sizes letterboxes.** Chrome then draws every frame at
  exactly the maximum (1920×1080), the tab enlarged inside black bars. Give a minimum too
  (`src/capture/tab-stream.ts`) and frames come at the tab's own size.
- **A captured tab whose page does not change can send no first frame.** Chrome sends the
  tab's picture when the page changes, and once as a reader starts; that one is sometimes
  lost (about 1 start in 50 under load). Then a recording or picture waited and failed.
  `firstFrame()` opens a second reader for a moment, which makes Chrome send it again.
- **A constant imported from another module is not a literal to the bundler.** Code behind
  `if (HELP_AVAILABLE)` stayed in the Firefox build. `import.meta.env.HELP`, written in place
  by `wxt.config.ts`, is dropped.
- **Something that moves away from focus must not move when it has the focus.** A mouse
  press focuses the button; if the recording bar moved then, the release landed elsewhere
  and Stop never clicked.
- **`seeked` fires before the new frame is drawn.** Tests that read a video's pixels after
  seeking wait for `requestVideoFrameCallback` too. And a decoded VP8 frame's colors drift
  (video color range): compare against the nearest of the colors used, not exact values.
- **Playwright answers CORS preflights itself when a route is set.** The end-to-end tests
  cannot prove the real servers' CORS headers; check those against the live site.
- **A popup closes as soon as it loses focus,** and with it any request it started. Choosing a
  file closes it too, so the help form has no file picker. While the requester records, the
  popup is closed: the request waits in `storage.session`, the recording in the offscreen
  document, and the background opens the popup again when the recording stops
  (`action.openPopup`, Chrome 127+), or the page says where it is.
- **Sizing one tab in Playwright sizes its whole window.** `openPopup` makes its tab 400 px
  wide, and a tab behind it is then captured 400 px wide too: the help tests give the window
  back to the page (`openHelp`). And a click in a tab brings that tab to the front.

## Working agreements

- Work order: scaffold → detectors 2 + 1 end-to-end with overlay → remaining detectors →
  popup/options → Playwright e2e. **Commit after each step.**
- Commits end with the `Co-Authored-By` trailer the tooling supplies, model name included.
  Do not put a model name or id anywhere else: commit subjects and bodies, PRs, code.

## Later phases — do NOT build yet, keep the architecture ready

- **Phase 2: Terms & conditions flag.** At sign-up form detection, find the terms/privacy link,
  summarize with Chrome's built-in Prompt/Summarizer API (with a fallback when unavailable),
  check against user-set conditions (no selling data, no tracking, …), quote the conflicting
  clause. Save terms text + hash locally at sign-up. UI disclaimer: general info, not legal advice.
- **Phase 3: "Report issue" to a11ypract.** Built, local only: `src/report/` makes a redacted
  report (words masked by default, no typed values, no query string, emails, phones and card
  numbers scrubbed), with an optional picture (`activeTab`) and an optional masked rrweb
  recording of the last moments (a setting, off by default, memory only). All of it is shown
  before saving, and it is saved as a JSON file and, without the two heavy parts, in local
  storage. Sending is built for help requests only ("Show us where it hurts", `src/help/`,
  Dan's decision, 2026-12-11). Still not to build without a decision: sending a "Report this
  page" report anywhere.
- **Phase 4: attention tools** (infinite-scroll speed bump, usage counter).
