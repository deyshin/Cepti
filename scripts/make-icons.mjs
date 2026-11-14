#!/usr/bin/env node
// Renders public/icon.svg to the PNG sizes the browser needs.
// Run with `npm run icons` after changing the SVG. Uses Playwright's Chromium,
// which is already a dev dependency, so no image library is needed.

import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const svg = await readFile(`${root}public/icon.svg`, 'utf8');
await mkdir(`${root}public/icon`, { recursive: true });

const browser = await chromium.launch();
try {
  for (const size of [16, 32, 48, 96, 128]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
    );
    await page.screenshot({ path: `${root}public/icon/${size}.png`, omitBackground: true });
    await page.close();
    console.log(`public/icon/${size}.png`);
  }
} finally {
  await browser.close();
}
