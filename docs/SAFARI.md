# Cepti in Safari

Safari runs the same extension code as Chrome, but Apple only installs an extension that
is wrapped in an app. The wrapping is done by Xcode, on a Mac. It cannot be done anywhere
else, so **these steps have not been run by the people who wrote them.** The Safari build
itself is produced and checked for shape; how it behaves in Safari is untested.

## What you need

- A Mac with a current macOS and Safari.
- Xcode from the Mac App Store (free), opened once so it finishes installing its tools.
- Node 22 or later.
- For iPhone or iPad, or to keep it installed without the developer switch: an Apple
  Developer account ($99 a year).

## Build

```bash
git clone https://github.com/deyshin/Cepti.git
```

```bash
cd Cepti && npm install
```

```bash
npm run build:safari
```

The extension is now in `.output/safari-mv3`.

## Wrap it in an app

```bash
xcrun safari-web-extension-converter .output/safari-mv3 --project-location ../cepti-safari --app-name Cepti --bundle-identifier org.a11ypract.cepti --macos-only
```

Leave out `--macos-only` to get an iPhone and iPad target as well. The command creates an
Xcode project in `../cepti-safari` and opens it. It also prints a list of anything in the
manifest Safari does not support; send that list back if it is not empty.

In Xcode, pick the "Cepti (macOS)" scheme and press Run. A small app opens; that is the
wrapper. Leave it running the first time.

## Switch it on in Safari

1. Safari → Settings → Advanced → tick "Show features for web developers".
2. Safari → Settings → Developer → tick "Allow unsigned extensions". Safari asks for your
   password, and forgets this setting every time it quits.
3. Safari → Settings → Extensions → tick Cepti.
4. Click Cepti in the toolbar, choose "Always Allow on Every Website". Without this it
   only runs on a page after you click its button there.

To skip step 2 for good, set your Apple Developer team under Signing & Capabilities for
both targets in Xcode and run again.

## After a change

Run `npm run build:safari` again, then Run in Xcode again. The converter step is only
needed once, unless the manifest changes.

## Things to check first, because Safari differs

- **Saving a report.** The file is offered through a download link made on the page. If
  Safari shows the file instead of saving it, use Settings → Reports → "Download all
  reports" in Cepti, which is the same data.
- **Toolbar number.** Safari may ignore the badge text colour; the number should still show.
- **"Leave this page"** on the look-alike warning goes back one page. If Safari refuses,
  nothing happens; use the Back button.
- **Keyboard shortcut** (Alt+Shift+F) may be taken by Safari or macOS.
- **iPhone and iPad:** there is no hover, so pointing at part of a page for a report is a
  tap. Untested.
