/**
 * "Show us where it hurts" is built for Chromium browsers for now: recording
 * needs tab capture and an offscreen document, and the intake API accepts an
 * extension only by its exact address (`chrome-extension://<id>`). Firefox and
 * Safari give each install an address of its own, so their builds leave the
 * feature out entirely: no help page, no network code, no new permissions.
 */
export const HELP_AVAILABLE: boolean = !import.meta.env.FIREFOX && !import.meta.env.SAFARI;

/** The browsers whose builds leave the feature out, for WXT's `exclude` options. */
export const HELP_EXCLUDED_BROWSERS = ['firefox', 'safari'];
