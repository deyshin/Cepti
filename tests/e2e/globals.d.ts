/**
 * Playwright runs some callbacks inside the extension's service worker
 * (`background.evaluate(...)`). There, `chrome` is the extension API.
 * This tells the type checker so; nothing is loaded at run time.
 */
declare const chrome: typeof import('wxt/browser').browser;
