import { defineConfig } from 'wxt';
import { PRODUCT_NAME } from './src/brand';

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  manifest: {
    name: PRODUCT_NAME,
    description:
      'Finds deceptive design on the pages you visit, explains it in plain language, and offers one-click fixes. Works fully on your device.',
    // Keep this list as short as possible. Detection runs in the content
    // script; nothing here grants network or browsing-history access.
    permissions: ['storage'],
    action: {
      default_title: PRODUCT_NAME,
    },
    commands: {
      'toggle-panel': {
        suggested_key: { default: 'Alt+Shift+F' },
        description: 'Open or close the findings panel',
      },
    },
  },
  hooks: {
    // WXT takes the toolbar tooltip from the popup's <title>. The product name
    // must come from src/brand.ts instead, so set it here.
    'build:manifestGenerated': (_wxt, manifest) => {
      if (manifest.action) manifest.action.default_title = PRODUCT_NAME;
    },
  },
});
