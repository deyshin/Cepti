# Cepti

**The anti-deception platform.** A browser add-on that finds deceptive design ("dark patterns")
on the pages you visit, explains each one in plain language, and offers a one-click fix.

Its edge is deceptive *behavior*, not malware or antivirus.

- Manifest V3. Chrome first, Firefox later.
- Checks pages fully on your device. No account, no telemetry. The only thing it ever sends
  is a help request you write and send yourself (Chrome only, see below).
- The add-on itself is built to WCAG 2.2 AA.
- Built by [a11ypract.org](https://a11ypract.org), an accessibility practice.

Status: Phase 1 MVP. Thirteen detectors, an on-page overlay, a popup, and an options page.
In Chrome, also "Show us where it hurts": a help request to the practice, with an optional
recording or picture of the page.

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
works from the keyboard; `Escape` closes the list. `Alt+Shift+S` stops a recording for a
help request.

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
fixtures: every detector, the popup, the options page, keyboard-only use, the privacy
guarantees, and a help request from start to finish (a real recording of a real tab, sent to
a stand-in for the practice's website). Add `HEADED=1` to watch.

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

- **Checking runs on your device.** Nothing is sent while you browse. The only network code
  in the built extension is the help form's script (`src/help/client.ts`, which the popup
  loads only when the form opens), and it sends only
  when the requester presses Send request: to the practice's intake API, and a recording to
  the one-time upload address that API hands out, which must be on a host listed in
  `src/rules/help.json`. No cookies, no referrer. Everything else (content
  scripts, background worker, the rest of the popup, options page, recorder) has no network API (`fetch`,
  `XMLHttpRequest`, `WebSocket`, `sendBeacon`, …), and the only outside addresses in the
  package are the practice's. The Firefox and Safari builds have no network code at all.
- **No analytics, no telemetry, no account.**
- **It never reads what you type into websites and never touches password fields.**
  Detectors read page text and author-written captions only. Text fields, text areas and
  editable regions are skipped. The field blur is a style; it reads nothing.
- **Permissions.** `storage`, and `activeTab` (to take a picture of a tab for a report, only
  when you ask for one and only after you pressed its toolbar button there). In Chrome, also
  `tabCapture` and `offscreen`: to record or picture a tab for a help request, again only a tab
  where you pressed the toolbar button, and only while you ask. Its content scripts run on web
  pages (http and https), which is how it can see what is on a page and fix it; the browser
  describes that at install as access to the sites you visit. It does not ask for your
  browsing history, your tabs, or anything else.
- **It stores these things, in `chrome.storage.local` on this browser only:**
  1. your settings;
  2. sites you paused, and sites where you asked not to see the look-alike warning again;
  3. for pages with sale timers: a short hash that stands for the page and timer, the
     seconds shown, and when. That is how a timer that starts over is spotted. Records
     expire after 24 hours and can be deleted from the options page.
  4. reports you chose to save with "Report this page", until you delete them;
  5. while a tab is recorded for a help request: which tab, and when it started. Gone when
     the recording stops. The recording itself is never stored: it stays in memory until it
     is sent or deleted, or its tab closes.

  And one thing in memory only (`chrome.storage.session`, gone when the browser closes): a
  help request you started and have not sent, with its pictures, so it is still there when
  you open the popup again. It goes when you send or delete it, or close its tab.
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
  overlay/                 shadow-DOM badges, side panel, look-alike banner, recording bar
  content/controller.ts    runs detectors, reconciles findings, drives the overlay
  report/                  "Report this page": redaction, snapshot, report file
  capture/                 recording: field blur, tab stream, VP8 encoder, WebM writer, trim
  help/                    "Show us where it hurts": the help form, its kept draft, form
                           rules, sending, and the background worker's part (control.ts)
  lib/                     dom, color, selector, text, hostname, punycode, settings, messages
  ui/                      shared pieces of the popup and options pages
  entrypoints/
    content/               content script (glue between the controller and the extension)
    fields.content.ts      blurs text fields in every frame while a tab is recorded (Chrome)
    background/            service worker: toolbar badge per tab, messaging, recording control
    popup/                 findings for the current tab, "Fix all", and the help form (Chrome)
    options/               settings page, with a switch per detector
    offscreen/             the recorder: reads the tab's frames and encodes them (Chrome)
fixtures/                  one specimen page per detector, plus clean.html and the
                           checkout page the help tests record (fields.html)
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
- Recording blurs what the browser knows as fields. Text drawn on a canvas (some online
  editors) is not a field to the browser, so it is not blurred. A frame that a page adds
  while it is being recorded reads the "recording" flag before it blurs, a few milliseconds
  in which it has usually drawn nothing yet. The requester checks the recording before
  sending, and can trim or delete it.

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

## Show us where it hurts

Stuck on a page? Ask [Accessibility Practice](https://www.a11ypract.org) for help, with a
recording or a picture of the page if you like. Chrome (and other Chromium browsers) only.

1. On the page, press the toolbar button and choose **Show us where it hurts**. The form opens
   in the popup: what went wrong, an optional recording or picture, and your email. The page's
   address (no query string or fragment) and your browser are filled in under **More
   choices**, with the rest of the web form's choices; change anything.
2. Optionally **record the page**: its tab only, picture only (no sound), up to 3 minutes.
   The popup closes so you can show the problem. Text boxes on the page are blurred while it
   records, in every frame of the page (payment forms framed from another site too) and in
   shadow roots, closed ones included. Password fields are never touched. A bar at the bottom
   of the page shows the time and has a Stop button; the popup and `Alt+Shift+S` stop it too.
   When the tab loads a new page, the recording pauses until that page's fields are blurred.
   Screen reader speech is not in the recording.
3. **Check it.** When the recording stops, the popup opens again on the form (Chrome 127 and
   later; otherwise the page says to press the toolbar button). It plays the recording back
   and lets you trim it, in one-second steps. What you see there is exactly what is sent. Or
   delete it. A reminder asks you to look for anything personal, like an address, that is not
   in a text box.
4. Optionally take a **picture of the page** (fields blurred the same way): up to 6, 4 MB in
   all. (Pictures from your computer are not offered: choosing a file closes the popup.)
5. **Send request.** Nothing leaves the computer before this. Keep the popup open until it
   is sent: closing it stops the send. A recording goes first, straight
   to the practice's private storage at a one-time address the intake API hands out (the API
   itself takes requests of a few megabytes at most). Then the request goes to the same intake
   API as the web form, marked as coming from the extension, with the recording's id. You get
   your case number on screen, and by email if you gave one.

Recording and pictures work only on a tab where you pressed the toolbar button (the browser's
`activeTab` rule), until that tab goes to another site. Otherwise the form says how to allow it.

What you started stays with its tab until you send it or delete it: close the popup, and it
opens on the form again next time. Close the tab or the browser, and it is gone.

**Settings** are in `src/rules/help.json` (the practice, its intake API and upload hosts, the
form's limits and choices, which match the web form) and `src/rules/recording.json` (length,
size, frame rate, codecs, and which fields are blurred).

**Server side**, in the practice's site (deyshin/A11yPract):

- The intake API answers the extension only from the origins listed in its
  `INTAKE_EXTENSION_ORIGINS` setting: add `chrome-extension://<id>` for each published build
  (Chrome Web Store, Edge Add-ons), or sending fails.
- The upload address comes from `POST /api/intake/upload`. It takes `type`, `size` and
  `seconds` and answers `{ ok, uploadUrl, recording }`. When it cannot (no storage set up,
  for one), a request with a recording offers to send without it.

## Safari

See [docs/SAFARI.md](docs/SAFARI.md). `npm run build:safari` makes the Safari build; the
last step needs Xcode on a Mac and is untested.

## Later phases (not built)

- **Phase 2: terms and conditions flag.** At sign-up, find the terms, summarize them with
  the browser's built-in model, check them against conditions the user sets, quote the
  clause that conflicts. General information, not legal advice.
- **Phase 3: report an issue to a11ypract.** Partly built: "Show us where it hurts" sends a
  help request with a reviewed, trimmed recording (Chrome). "Report this page" still saves a
  local JSON file only; sending those is not decided.
- **Phase 4: attention tools.** An infinite-scroll speed bump and a usage counter.

Conventions for contributors (human or otherwise) are in [CLAUDE.md](./CLAUDE.md).
