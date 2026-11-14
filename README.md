# Cepti

The anti-deception platform. A browser add-on that finds deceptive design ("dark patterns")
on the pages you visit, explains each one in plain language, and offers a one-click fix.

Status: MVP in progress. Chrome first (Manifest V3), Firefox later.
Built by [a11ypract.org](https://a11ypract.org).

Full install, test, privacy, and "how to add a rule" docs land with the first detectors.
Conventions are in [CLAUDE.md](./CLAUDE.md).

```
npm install
npm run build     # then load .output/chrome-mv3 as an unpacked extension
npm run check     # lint + unit tests + end-to-end tests
```
