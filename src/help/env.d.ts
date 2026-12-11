/**
 * `import.meta.env.HELP`: true in builds that have "Show us where it hurts".
 *
 * The feature is built for Chromium browsers for now: recording needs tab
 * capture and an offscreen document, and the intake API accepts an extension
 * only by its exact address (`chrome-extension://<id>`). Firefox and Safari
 * give each install an address of its own, so their builds leave the feature
 * out entirely: no help page, no network code, no new permissions.
 *
 * wxt.config.ts sets it per browser, as a literal `true` or `false` written
 * into the code at build time. Test it right where it is needed
 * (`if (import.meta.env.HELP)`), not through a constant in another module:
 * only a literal lets the bundler drop the help code from the other builds.
 * Unit tests run without it (undefined).
 */
interface ImportMetaEnv {
  readonly HELP: boolean;
}
