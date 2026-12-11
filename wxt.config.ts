import { defineConfig } from 'wxt';
import { PRODUCT_NAME } from './src/brand';

/**
 * "Show us where it hurts" (asking a11ypract.org for help, with a recording or
 * picture of the page) is in the Chromium builds only. See src/help/env.d.ts.
 */
const withHelp = (browser: string) => browser !== 'firefox' && browser !== 'safari';

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  manifest: ({ browser }) => ({
    name: PRODUCT_NAME,
    description: withHelp(browser)
      ? 'Flags deceptive design and explains it in plain words, all on your device. Stuck on a page? Ask an accessibility practice for help.'
      : 'Finds deceptive design on the pages you visit, explains it in plain language, and offers one-click fixes. Works fully on your device.',
    // Keep this list as short as possible. Detection runs in the content
    // script; nothing here grants network or browsing-history access.
    // activeTab: lets "Report this page" take a picture of the tab, and only after the
    // user pressed the toolbar button on it.
    // tabCapture and offscreen (Chromium): let "Show us where it hurts" record or picture
    // the tab the user pressed the toolbar button on (activeTab again), in an offscreen
    // document, when the user asks. Neither grants access to any site.
    permissions: withHelp(browser) ? ['storage', 'activeTab', 'tabCapture', 'offscreen'] : ['storage', 'activeTab'],
    // Tab capture for a chosen tab from the background worker, and runtime.getContexts.
    ...(withHelp(browser) ? { minimum_chrome_version: '116' } : {}),
    action: {
      default_title: PRODUCT_NAME,
    },
    commands: {
      'toggle-panel': {
        suggested_key: { default: 'Alt+Shift+F' },
        description: 'Open or close the findings panel',
      },
      // Same name as STOP_RECORDING_COMMAND in src/lib/messages.ts.
      ...(withHelp(browser)
        ? {
            'stop-recording': {
              suggested_key: { default: 'Alt+Shift+S' },
              description: 'Stop recording a page for a help request',
            },
          }
        : {}),
    },
  }),
  vite: (env) => ({
    // Whether this build has "Show us where it hurts", written into the code as
    // a literal so the other builds leave its code out (src/help/env.d.ts).
    define: { 'import.meta.env.HELP': JSON.stringify(withHelp(env.browser)) },
    plugins: [
      {
        // The recording library compares text against U+FFFE, written as the raw
        // character. Chrome refuses to load a content script that contains it
        // ("isn't UTF-8 encoded"), so write such characters as escapes instead.
        name: 'escape-noncharacters',
        generateBundle(_options, bundle) {
          for (const file of Object.values(bundle)) {
            if (file.type === 'chunk') {
              file.code = file.code.replace(/[\uFFFE\uFFFF]/g, (c) => '\\u' + c.charCodeAt(0).toString(16));
            }
          }
        },
      },
    ],
    build: {
      // Vite's module-preload polyfill calls fetch(). It would only ever load
      // the extension's own files, but "no network calls" is easier to prove
      // when the bundle contains no network API at all.
      modulePreload: { polyfill: false },
    },
  }),
  hooks: {
    // WXT takes the toolbar tooltip from the popup's <title>. The product name
    // must come from src/brand.ts instead, so set it here.
    'build:manifestGenerated': (_wxt, manifest) => {
      if (manifest.action) manifest.action.default_title = PRODUCT_NAME;
    },
  },
});
