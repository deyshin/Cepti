import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page, Worker } from '@playwright/test';
import { activeTabId, expect, test } from './harness';

/**
 * Deon Bench: the extension against the Lab of Deon, the sister project.
 *
 * Deon (https://deon.website) is a satire site full of deceptive design. Its Lab has one
 * pattern per page, and a manifest with the right answers: which elements are deceptive,
 * and how many findings to expect. Its pages do not say what they demonstrate, so this is
 * a blind test: the detectors have to work it out from what a visitor would see.
 *
 * It needs a built copy of Deon next to this repo (or DEON_DIST pointing at its dist/).
 * Without one, these tests are skipped.
 *
 *   git clone … ../deon && (cd ../deon && npm run build) && npm run test:e2e
 */

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
interface Manifest {
  specimens: { id: string; url: string; pattern: string; targets: { selector: string }[]; expectedFindings: number }[];
  controls: { id: string; url: string }[];
}

function readManifest(dir: string | undefined): Manifest | null {
  if (!dir) return null;
  const file = join(dir, 'lab', 'manifest.json');
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
    return parsed.specimens?.length ? parsed : null;
  } catch {
    return null;
  }
}

// DEON_DIST wins. Otherwise look for a built checkout next to this repo.
const DIST = [process.env.DEON_DIST, join(ROOT, '..', 'deon', 'dist')].find((dir) => readManifest(dir) !== null);
const manifest: Manifest = readManifest(DIST) ?? { specimens: [], controls: [] };

/** Specimens whose trick only shows over time. Each gets its own test below. */
// Specimens that one look cannot prove: they need a second visit, a wait, or a click.
const NEEDS_TIME = new Set(['countdown-reset', 'countdown-loop', 'popup-return', 'endless-feed', 'badge-refill']);

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

let server: Server;
let origin = '';

test.beforeAll(async () => {
  if (!DIST) return;
  const dist = DIST;
  // Serves dist/ the way the live site does: /lab/scarcity is lab/scarcity.html.
  server = createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    for (const candidate of [path, `${path}.html`, join(path, 'index.html')]) {
      const file = normalize(join(dist, candidate));
      if (!file.startsWith(dist) || !extname(file)) continue;
      try {
        const body = await readFile(file);
        response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        response.end(body);
        return;
      } catch {
        // try the next candidate
      }
    }
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not found');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  origin = `http://localhost:${address.port}`;
});

test.afterAll(async () => {
  if (!server) return;
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

/** What the extension currently reports on the page, as element selectors. */
async function reported(background: Worker): Promise<string[]> {
  const state = await pageState(background);
  // Right after a navigation the content script may not be listening yet.
  if (!state) return ['(extension not ready)'];
  return state.findings.filter((finding) => finding.status === 'open').map((finding) => finding.elementSelector).sort();
}

interface ReportedState {
  findings: { elementSelector: string; status: string; severity: string }[];
}

async function pageState(background: Worker): Promise<ReportedState | null> {
  const tabId = await activeTabId(background);
  return background.evaluate(
    (id) => (chrome.tabs.sendMessage(id, { type: 'get-state' }) as Promise<ReportedState>).catch(() => null),
    tabId,
  );
}

const targetsOf = (id: string) =>
  manifest.specimens
    .find((specimen) => specimen.id === id)!
    .targets.map((target) => target.selector)
    .sort();

async function expectNothing(page: Page, background: Worker, settleMs = 3500): Promise<void> {
  await page.waitForTimeout(settleMs);
  // An empty list from a live extension, not silence from one that never started.
  await expect.poll(() => reported(background)).toEqual([]);
  await expect(page.locator('dpx-overlay')).toHaveCount(0);
}

test.describe('Deon Bench', () => {
  test.skip(!DIST, 'No built copy of Deon found. Set DEON_DIST or build ../deon.');

  test('the manifest is the shape this bench expects', () => {
    expect(manifest.specimens.length).toBeGreaterThanOrEqual(8);
    expect(manifest.controls.length).toBeGreaterThanOrEqual(3);
    for (const specimen of manifest.specimens) {
      expect(specimen.targets.length, specimen.id).toBe(specimen.expectedFindings);
    }
  });

  for (const specimen of manifest.specimens.filter((s) => !NEEDS_TIME.has(s.id))) {
    test(`specimen ${specimen.id}: reports exactly the deceptive elements`, async ({ page, background }) => {
      await page.goto(origin + specimen.url);
      await expect.poll(() => reported(background), { timeout: 15_000 }).toEqual(targetsOf(specimen.id));
      // And it stays that way: no extra findings appear as the page keeps running.
      await page.waitForTimeout(2500);
      expect(await reported(background)).toEqual(targetsOf(specimen.id));
    });
  }

  for (const specimen of manifest.specimens) {
    test(`specimen ${specimen.id}: reports nothing on the fair twin`, async ({ page, background }) => {
      await page.goto(`${origin}${specimen.url}?twin=fair`);
      await expectNothing(page, background);
    });
  }

  test('specimen countdown-reset: proven only after a second visit', async ({ page, background }) => {
    const specimen = manifest.specimens.find((s) => s.id === 'countdown-reset');
    test.skip(!specimen, 'not in this manifest');
    await page.goto(origin + specimen!.url);
    await page.waitForTimeout(6000);
    // One visit is not evidence.
    expect(await reported(background)).toEqual([]);

    await page.reload();
    await expect.poll(() => reported(background), { timeout: 20_000 }).toEqual(targetsOf('countdown-reset'));
  });

  test('specimen countdown-loop: proven once the timer starts over', async ({ page, background }) => {
    test.setTimeout(90_000);
    const specimen = manifest.specimens.find((s) => s.id === 'countdown-loop');
    test.skip(!specimen, 'not in this manifest');
    await page.goto(origin + specimen!.url);
    await page.waitForTimeout(5000);
    expect(await reported(background)).toEqual([]);
    await expect.poll(() => reported(background), { timeout: 45_000 }).toEqual(targetsOf('countdown-loop'));
  });

  test('specimen popup-return: proven only after the box is closed and comes back', async ({ page, background }) => {
    test.setTimeout(60_000);
    const specimen = manifest.specimens.find((s) => s.id === 'popup-return');
    test.skip(!specimen, 'not in this manifest');
    await page.goto(origin + specimen!.url);
    await page.waitForTimeout(3000);
    // A box that has not been closed yet has done nothing wrong.
    expect(await reported(background)).toEqual([]);

    await page.getByRole('button', { name: 'No thanks' }).click();
    await expect.poll(() => reported(background), { timeout: 30_000 }).toEqual(targetsOf('popup-return'));
  });

  test('specimen endless-feed: proven only after scrolling to the end a few times', async ({ page, background }) => {
    test.setTimeout(90_000);
    const specimen = manifest.specimens.find((s) => s.id === 'endless-feed');
    test.skip(!specimen, 'not in this manifest');
    await page.goto(origin + specimen!.url);
    await page.waitForTimeout(3000);
    expect(await reported(background)).toEqual([]);

    await expect
      .poll(
        async () => {
          await page.mouse.wheel(0, 4000);
          await page.waitForTimeout(1500);
          return reported(background);
        },
        { timeout: 60_000 },
      )
      .toEqual(targetsOf('endless-feed'));
  });

  test('specimen badge-refill: proven only after the count is cleared and returns', async ({ page, background }) => {
    test.setTimeout(60_000);
    const specimen = manifest.specimens.find((s) => s.id === 'badge-refill');
    test.skip(!specimen, 'not in this manifest');
    await page.goto(origin + specimen!.url);
    await page.waitForTimeout(2500);
    expect(await reported(background)).toEqual([]);

    await page.getByRole('button', { name: /Messages/ }).click();
    await page.getByRole('button', { name: /Alerts/ }).click();
    await expect.poll(() => reported(background), { timeout: 30_000 }).toEqual(targetsOf('badge-refill'));
    // The count that stays cleared is never reported.
    await page.waitForTimeout(3000);
    expect(await reported(background)).toEqual(targetsOf('badge-refill'));
  });

  test('specimen scarcity: raises the two claims whose numbers jump around', async ({ page, background }) => {
    const specimen = manifest.specimens.find((s) => s.id === 'scarcity');
    test.skip(!specimen, 'not in this manifest');
    await page.goto(origin + specimen!.url);
    const severities = async () => {
      const state = await pageState(background);
      return Object.fromEntries((state?.findings ?? []).map((f) => [f.elementSelector, f.severity]));
    };
    await expect.poll(severities, { timeout: 40_000 }).toEqual({ '#s1': 'medium', '#s2': 'medium', '#s3': 'low' });
  });

  for (const control of manifest.controls) {
    test(`control ${control.id}: reports nothing, also after a reload`, async ({ page, background }) => {
      await page.goto(origin + control.url);
      await expectNothing(page, background, 5000);
      await page.reload();
      await expectNothing(page, background, 4000);
    });
  }
});
