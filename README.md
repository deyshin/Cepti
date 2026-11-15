# Cepti

**The anti-deception platform.** A browser add-on that finds deceptive design ("dark patterns")
on the pages you visit, explains each one in plain language, and offers a one-click fix.

Its edge is deceptive *behavior*, not malware or antivirus.

- Manifest V3. Chrome first, Firefox later.
- Works fully on your device. No network calls, no account, no telemetry.
- The add-on itself is built to WCAG 2.2 AA.
- Built by [a11ypract.org](https://a11ypract.org), an accessibility practice.

Status: Phase 1 MVP. Thirteen detectors, an on-page overlay, a popup, and an options page.

## What it detects

| # | Detector | Flags | One-click fix |
| --- | --- | --- | --- |
| 1 | Box ticked for you | A checkbox or toggle that is already on and mentions an add-on, insurance, a subscription, a newsletter, marketing, or sharing with partners | Untick it and highlight it |
| 2 | Guilt-trip button | A decline worded to shame you ("No thanks, I don't want to save money") | Rewrite it to "No thanks" |
| 3 | Timer that starts over | A sale timer that restarts when the page reloads, or runs out and starts again | Hide it and leave a note |
| 4 | Pressure claim | "Only 2 left", "37 people are viewing this", "Selling fast". Raised when the number jumps around | Dim it and label it "Unverified claim" |
| 5 | Hard-to-read renewal terms | Auto-renewal and billing text under 12px or under 4.5:1 contrast | Make it 16px, black on white |
| 6 | Lopsided consent choice | A consent prompt where "no" is a plain link, under half the size, much fainter, or missing | Restyle "no" to match "yes" |
| 7 | Lopsided choice | A pale or tiny "No thanks", "Maybe later" or "Cancel membership" next to a prominent button; one radio option in pale or tiny text while another stands out (refund to store credit vs. your own card) | Restyle the weak choice to match the strong one |
| 8 | Hard-to-see advert label | "Sponsored", "Promoted", "Paid post", "Ad" under 11px or below 4.5:1 contrast | Make the label 16px, black on white |
| 9 | Pop-up that comes back | A dialog the visitor used or closed, back on screen within three minutes. Raised only after that was seen | Hide it and leave a note |
| 10 | Next one starts by itself | "Next episode in 8", "Up next in 5s", once the number has been seen going down | None. A warning |
| 11 | Page with no end | A list that has grown at least three times as the visitor reached its end, unless they pressed a "Load more" control | None yet. A warning |
| 12 | Count that refills | A small count on a button or link that the visitor cleared by clicking, back within 90 seconds | None. A warning |
| 13 | Look-alike web address | `paypa1.com`, `rnicrosoft.com`, look-alike letters from other alphabets, near typos | None. A warning banner that can be dismissed and never blocks the page |

All detectors are deterministic heuristics. No AI in this phase. Every fix can be undone.

## Install (unpacked)

You need Node 22 or newer.

```bash
npm install
```

```bash
npm run build
```

Then in Chrome:

1. Open `chrome://extensions`.
2. Switch on **Developer mode** (top right).
3. Choose **Load unpacked** and pick the `.output/chrome-mv3` folder.

To try it on the specimen pages, serve them locally and open the link it prints:

```bash
npm run fixtures
```

For development with live reload, use `npm run dev` instead of `npm run build`.

**Using it.** Flagged elements get a numbered badge. The button in the bottom-right corner
opens the list of findings. So does the toolbar button, and `Alt+Shift+F`. Everything
works from the keyboard; `Escape` closes the list.

## Run the tests

```bash
npm run lint
```

Type-checks the extension code, then the files that run in Node (config and end-to-end
specs). Then runs the convention linter, which enforces the privacy rules, the
no-remote-code rule and the one-brand-constant rule mechanically, and keeps Node APIs out
of extension code.

```bash
npm test
```

Unit tests: Vitest in **browser mode**, in real Chromium. Detectors run against the pages
in `fixtures/` with real layout and computed styles.

```bash
npm run test:e2e
```

Builds the extension, loads it unpacked into Chromium, and drives it end to end on the
fixtures: every detector, the popup, the options page, keyboard-only use, and the privacy
guarantees. Add `HEADED=1` to watch.

```bash
npm run check
```

All of the above. The first time, Playwright needs its browser:

```bash
npx playwright install chromium
```

### Deon Bench

[Deon](https://deon.website) is the sister project: a satire site full of deceptive design.
Its Lab has one pattern per page and a manifest of the right answers, and its pages do not
say what they demonstrate. That makes it a blind test for the detectors here.

With a built checkout of Deon next to this repo (`../deon/dist`), or `DEON_DIST` pointing
at one, `npm run test:e2e` also runs the bench: the extension must report exactly the
deceptive elements on every specimen, and nothing on the fair twins or the honest controls.
Without a copy of Deon, the bench is skipped.

```bash
DEON_DIST=../deon/dist npm run test:e2e
```

## Privacy

These are hard constraints, not goals. Tests fail if they are broken.

- **Everything runs on your device.** The built extension contains no network API
  (`fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, …) and refers to no outside address.
- **No analytics, no telemetry, no account.**
- **It never reads what you type and never touches password fields.** Detectors read page
  text and author-written captions only. Text fields, text areas and editable regions are skipped.
- **It asks for two permissions: `storage`, and `activeTab`** (to take a picture of a tab for
  a report, only when you ask for one and only after you pressed its toolbar button there). Its content script runs on web pages (http and
  https), which is how it can see what is on a page and fix it; the browser describes that
  at install as access to the sites you visit. It does not ask for your browsing history,
  your tabs, or anything else.
- **It stores four things, in `chrome.storage.local` on this browser only:**
  1. your settings;
  2. sites you paused, and sites where you asked not to see the look-alike warning again;
  3. for pages with sale timers: a short hash that stands for the page and timer, the
     seconds shown, and when. That is how a timer that starts over is spotted. Records
     expire after 24 hours and can be deleted from the options page.
  4. reports you chose to save with "Report this page", until you delete them.
- **No remote code.** Detector rules ship as local JSON.

The same statement is on the options page.

## How it is built

```
src/
  brand.ts                 the product name, in one constant
  types.ts                 Finding, FixAction, Detector, Severity
  rules/*.json             every tunable; rules/index.ts validates and compiles them
  detectors/               one file per detector, plus the registry
  fixes/                   applies and undoes fixes
  overlay/                 shadow-DOM badges, side panel, look-alike banner
  content/controller.ts    runs detectors, reconciles findings, drives the overlay
  lib/                     dom, color, selector, text, hostname, punycode, settings, messages
  ui/                      shared pieces of the popup and options page
  entrypoints/
    content/               content script (glue between the controller and the extension)
    background/            service worker: toolbar badge per tab, messaging
    popup/                 findings for the current tab, a switch per detector, "Fix all"
    options/               settings page
fixtures/                  one specimen page per detector, plus clean.html
tests/unit/                Vitest, browser mode
tests/e2e/                 Playwright, with the extension loaded
site/                      the cepti.app one-pager
```

Every detector has the same interface:

```ts
detect(root: Document): Finding[]
// Finding = { id, detectorId, severity, elementSelector, plainExplanation, fix?: FixAction }
```

Detectors are pure DOM code. They never call extension APIs. The content script re-runs
them when the page changes (a debounced `MutationObserver`).

## How to add a rule

Tunables live in JSON, never in code. To teach a detector a new phrase or threshold:

1. **Edit the rule file** in `src/rules/`. For example, add a pattern to `shamePatterns`
   in `confirmshaming.json`. Patterns are regular expressions, matched without regard to case.
2. **Add a specimen** to the detector's page in `fixtures/` (or a line to the phrase
   table in its test).
3. **Add an honest look-alike** to `fixtures/clean.html`: something close to your new
   rule that must *not* be flagged.
4. **Run `npm test`.** The loader validates every rule file and names the file and path
   of anything wrong. The clean page must still produce zero findings.

Explanation text also lives in the rule files. Keep it to two sentences at a 6th–8th grade
reading level; a test measures both. Use `{product}` where the product name belongs.

### Per-site overrides

When a site needs help, add it to `src/rules/site-overrides.json`. A key also covers its
subdomains.

```json
{
  "sites": {
    "example.com": {
      "disableDetectors": ["scarcity"],
      "ignoreSelectors": [".real-stock-counter"],
      "consent": {
        "dialogSelectors": ["#privacy-box"],
        "acceptSelectors": ["#privacy-box .yes"],
        "rejectSelectors": ["#privacy-box .no"]
      }
    }
  }
}
```

### Adding a detector

1. Add its id to `DETECTOR_IDS` in `src/types.ts`.
2. Add `src/rules/<id>.json` and a `compile…` function in `src/rules/index.ts`.
3. Add `src/detectors/<id>.ts` exporting `create…Detector(rules, env)`, and register it
   in `src/detectors/index.ts`.
4. If it needs a new kind of fix, add it to `FixAction` and `src/fixes/`. Fixes must be reversible.
5. Add `fixtures/<id>.html`, an honest look-alike in `clean.html`, and tests.

## Renaming the product

Change `PRODUCT_NAME` in `src/brand.ts`. That is the only place under `src/` where the
name is written, and `npm run lint` keeps it that way. Stored settings are not affected.

## Known limits

- Checks the top frame only. Consent tools that live in an iframe are not seen.
- Does not look inside shadow DOM.
- While a page shows a native modal `<dialog>`, the browser makes everything else inert,
  including the on-page list. Use the toolbar popup: it shows and fixes the same findings.
- Wording rules are English only.
- The look-alike check uses a short bundled list of well-known sites and a short list of
  two-part endings (`co.uk`), not the full Public Suffix List.
- Heuristics can be wrong. Every finding can be hidden, every fix undone, and a site paused.

## Dependencies

WXT, TypeScript, Vitest (with its Playwright browser provider), Playwright and rrweb (the
recording for reports), plus Vite, which WXT and Vitest require, and Node's type definitions (`@types/node`), so the config
files and end-to-end specs are type-checked too. Nothing else. Adding a dependency needs a
decision first.

ESLint is left out on purpose for now: its TypeScript support (`typescript-eslint`) does
not accept TypeScript 7 yet. Strict `tsc` and the convention linter cover that ground.

## Report this page

For pages that are deceptive, confusing or unclear, or where you could not do what you
came to do. Open it from the toolbar button or from the list of findings.

1. Say what was wrong, and add a note in your own words if you like.
2. Optionally point at the part of the page you mean (click it, or Tab to it and press Enter).
3. Read the preview: it shows everything that will be saved.
4. Save. You get a JSON file, and a copy is kept in this browser (Settings → Reports,
   where all reports can be downloaded again or deleted).

What a report holds: the page address without its query string, the window size, the
structure, sizes and a few styles of the part you pointed at, your note, and what the
detectors found. Words on the page are replaced letter by letter with "x" unless you tick
"Include the words"; then emails, phone numbers and card numbers are removed. Text typed
into the page, password fields and link targets are never included. Nothing is sent
anywhere. Limits and the redaction patterns are in `src/rules/report.json`.

Two optional extras, both off unless you choose them:

- **A picture of the page.** Tick "Include a picture" on the report form. It shows everything
  on screen, including anything typed, so take it before typing something private. It only
  works when the report was opened from the toolbar button; that is what lets the browser
  take it.
- **A recording of the last moments.** Switch on "Keep a short recording for reports" in
  Settings. From then on about the last half minute on each page is held in memory
  ([rrweb](https://github.com/rrweb-io/rrweb) format). All text is replaced by asterisks,
  every field is masked, and comments, scripts and images are left out. It is dropped when
  you leave the page and reaches a file only if you tick "Include a recording" on a report.
  It makes pages a little heavier, which is why it is off by default.

The picture and the recording go into the saved file only. The copy kept in the browser
leaves them out, because they are large.

Not part of it yet: sending a report to anyone.

## Safari

See [docs/SAFARI.md](docs/SAFARI.md). `npm run build:safari` makes the Safari build; the
last step needs Xcode on a Mac and is untested.

## Later phases (not built)

- **Phase 2: terms and conditions flag.** At sign-up, find the terms, summarize them with
  the browser's built-in model, check them against conditions the user sets, quote the
  clause that conflicts. General information, not legal advice.
- **Phase 3: report an issue to a11ypract.** A masked, locally redacted recording with a
  mandatory review screen and explicit consent. Local JSON export only for now.
- **Phase 4: attention tools.** An infinite-scroll speed bump and a usage counter.

Conventions for contributors (human or otherwise) are in [CLAUDE.md](./CLAUDE.md).
