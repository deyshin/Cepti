#!/usr/bin/env node
// Renders public/icon.svg to the PNG sizes the browser needs.
// Run with `npm run icons` after changing the SVG. Uses Playwright's Chromium,
// which is already a dev dependency, so no image library is needed.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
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

  // The website uses the same mark as its favicon and on its share image.
  await writeFile(`${root}site/favicon.svg`, svg);
  console.log('site/favicon.svg');

  const card = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await card.setContent(`<!doctype html>
    <style>
      html, body { margin: 0; }
      body { width: 1200px; height: 630px; box-sizing: border-box; padding: 76px 84px; background: #101828; color: #ffffff;
             font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; display: flex; flex-direction: column; }
      .brand { display: flex; align-items: center; gap: 22px; font-size: 54px; font-weight: 800; letter-spacing: -0.01em; }
      .brand svg { width: 84px; height: 84px; border-radius: 20px; outline: 3px solid #a5b4fc; }
      .kicker { margin-top: auto; color: #a5b4fc; font-size: 30px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; }
      h1 { margin: 14px 0 0; font-size: 92px; line-height: 1.02; letter-spacing: -0.03em; font-weight: 800; }
    </style>
    <div class="brand">${svg}<span>Cepti</span></div>
    <div class="kicker">The anti-deception platform</div>
    <h1>See the trick<br>before it works.</h1>`);
  await card.screenshot({ path: `${root}site/og.png` });
  await card.close();
  console.log('site/og.png');
} finally {
  await browser.close();
}
