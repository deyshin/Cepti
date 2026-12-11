import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, chromium, expect, type BrowserContext, type Page, type Worker } from '@playwright/test';

/**
 * End-to-end harness: a real Chromium with the built, unpacked extension
 * loaded, pointed at the pages in `fixtures/` served from a local web server.
 *
 * Nothing here talks to the internet. The browser is started with no proxy,
 * and a few made-up hostnames are mapped to this machine so the
 * lookalike-domain detector can be tested against a real address bar.
 */

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const EXTENSION_DIR = join(ROOT, '.output', 'chrome-mv3');
const FIXTURES_DIR = join(ROOT, 'fixtures');

export const EXTENSION_OUTPUT = EXTENSION_DIR;

/**
 * The id Chromium gives the unpacked extension. It comes from the folder's
 * absolute path, so it is known before the browser starts: the first 16 bytes
 * of the path's SHA-256, written with the letters a to p for 0 to f.
 */
export function unpackedExtensionId(dir = EXTENSION_DIR): string {
  const hex = createHash('sha256').update(realpathSync(dir)).digest('hex').slice(0, 32);
  return [...hex].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('');
}

/** Hostnames that resolve to the local fixture server inside the test browser. */
export const MAPPED_HOSTS = [
  'paypa1.com',
  'paypall.com',
  'rnicrosoft.com',
  'xn--pypal-4ve.com',
  'fernleaf-books.test',
];

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export interface FixtureServer {
  port: number;
  /** URL of a fixture page on localhost, e.g. `url('clean.html')`. */
  url(path: string): string;
  /** URL of a fixture page as seen under another hostname (must be in MAPPED_HOSTS). */
  urlOn(hostname: string, path: string): string;
}

async function startServer(): Promise<{ server: Server; port: number }> {
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      const file = normalize(join(FIXTURES_DIR, pathname === '/' ? 'clean.html' : pathname));
      if (!file.startsWith(FIXTURES_DIR)) throw new Error('outside fixtures');
      const body = await readFile(file);
      response.writeHead(200, {
        'content-type': MIME[extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      response.end(body);
    } catch {
      response.writeHead(404, { 'content-type': 'text/plain' });
      response.end('not found');
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server has no port');
  return { server, port: address.port };
}

interface Options {
  /**
   * Lets the extension record and picture any tab, as if its toolbar button
   * had been pressed there. Playwright cannot press the toolbar button, so the
   * help tests start the browser with its switch for allowing one extension
   * to capture tabs (`--allowlisted-extension-id`). Off for every other test.
   */
  allowCapture: boolean;
}

interface Fixtures {
  context: BrowserContext;
  page: Page;
  server: FixtureServer;
  /** The extension's background service worker. */
  background: Worker;
  extensionId: string;
  /** Every URL the browser asked for during the test (pages, workers, the extension). */
  requests: string[];
}

export const test = base.extend<Fixtures & Options>({
  allowCapture: [false, { option: true }],

  server: async ({}, use) => {
    const { server, port } = await startServer();
    await use({
      port,
      url: (path) => `http://localhost:${port}/${path}`,
      urlOn: (hostname, path) => `http://${hostname}:${port}/${path}`,
    });
    // The browser keeps connections alive; do not wait for them to time out.
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  },

  requests: async ({}, use) => {
    await use([]);
  },

  context: async ({ requests, allowCapture }, use) => {
    if (!existsSync(join(EXTENSION_DIR, 'manifest.json'))) {
      throw new Error(`No built extension at ${EXTENSION_DIR}. Run "npm run build" first (npm run test:e2e does).`);
    }
    const context = await chromium.launchPersistentContext('', {
      // The full browser in new headless mode: the old headless shell cannot load extensions.
      channel: 'chromium',
      headless: !process.env.HEADED,
      viewport: { width: 1280, height: 800 },
      args: [
        `--disable-extensions-except=${EXTENSION_DIR}`,
        `--load-extension=${EXTENSION_DIR}`,
        '--no-proxy-server',
        `--host-resolver-rules=${MAPPED_HOSTS.map((host) => `MAP ${host} 127.0.0.1`).join(', ')}`,
        ...(allowCapture ? [`--allowlisted-extension-id=${unpackedExtensionId()}`] : []),
      ],
    });
    context.on('request', (request) => requests.push(request.url()));
    await use(context);
    await context.close();
  },

  background: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    // DEBUG_BG=1 prints what the background worker logs, for chasing a failure.
    if (process.env.DEBUG_BG) worker.on('console', (message) => console.log('[background]', message.text()));
    await use(worker);
  },

  extensionId: async ({ background, allowCapture }, use) => {
    const id = new URL(background.url()).host;
    if (allowCapture && id !== unpackedExtensionId()) {
      throw new Error(`The extension loaded as ${id}, not ${unpackedExtensionId()}: capture was allowed for the wrong id.`);
    }
    await use(id);
  },

  page: async ({ context, background: _background }, use) => {
    // Waiting for the worker first means the extension is fully loaded before any page is.
    const page = context.pages()[0] ?? (await context.newPage());
    await use(page);
  },
});

export { expect };

/** The on-page launcher button ("3 findings"). */
export function launcher(page: Page) {
  return page.locator('.launcher');
}

/** Opens the findings panel and returns it. */
export async function openPanel(page: Page) {
  await launcher(page).click();
  const panel = page.getByRole('region', { name: /finding/ });
  await expect(panel).toBeVisible();
  return panel;
}

/** The id of the tab that is in front. Ask before opening extension pages in new tabs. */
export async function activeTabId(background: Worker): Promise<number> {
  const id = await background.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab?.id ?? -1;
  });
  if (id < 0) throw new Error('no active tab');
  return id;
}

/** Opens the toolbar popup in a tab of its own, showing the findings of `tabId`. */
export async function openPopup(context: BrowserContext, extensionId: string, tabId: number): Promise<Page> {
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 400, height: 800 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`);
  return popup;
}

export async function openOptions(context: BrowserContext, extensionId: string): Promise<Page> {
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  return options;
}

/** The number shown on the toolbar button for a tab ('' when there is none). */
export function toolbarBadge(background: Worker, tabId: number): Promise<string> {
  return background.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId);
}
