import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { EXTENSION_OUTPUT, expect, launcher, openOptions, openPanel, openPopup, activeTabId, test } from './harness';

/** The practice's addresses, which only the help form uses: see src/help/client.ts. */
const HELP = JSON.parse(readFileSync(new URL('../../src/rules/help.json', import.meta.url), 'utf8')) as {
  site: string;
  intake: { endpoint: string; uploadEndpoint: string };
};

/** The popup's script, as a path in the package ('chunks/popup-….js'). */
function popupScript(): string {
  const html = readFileSync(join(EXTENSION_OUTPUT, 'popup.html'), 'utf8');
  const scripts = [...html.matchAll(/<script[^>]*\ssrc="\/([^"]+)"/g)].map((m) => m[1]!);
  expect(scripts).toHaveLength(1);
  return scripts[0]!;
}

/** The help form's script, which the popup loads when the form opens ('chunks/help-form-….js'). */
function helpFormScript(): string {
  const popup = readFileSync(join(EXTENSION_OUTPUT, popupScript()), 'utf8');
  const loads = [...popup.matchAll(/import\(\s*[`'"]\.\/(help-form-[\w-]+\.js)[`'"]\s*\)/g)].map((m) => `chunks/${m[1]!}`);
  expect(loads).toHaveLength(1);
  return loads[0]!;
}

/** Every file the built extension ships, as [relative path, text]. */
function shippedFiles(dir = EXTENSION_OUTPUT, prefix = ''): [string, string][] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) return shippedFiles(full, rel);
    return /\.(js|html|json|css)$/.test(name) ? [[rel, readFileSync(full, 'utf8')] as [string, string]] : [];
  });
}

test.describe('privacy: what the built extension is able to do', () => {
  test('asks for storage, activeTab, tabCapture and offscreen, and nothing else', () => {
    const manifest = JSON.parse(readFileSync(join(EXTENSION_OUTPUT, 'manifest.json'), 'utf8'));
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual([
      'storage',
      // A picture of the tab for a report, or a recording or picture for a help request:
      // only of a tab where the toolbar button was pressed.
      'activeTab',
      // Record or picture that one tab, for a help request.
      'tabCapture',
      // The recorder runs in an offscreen document, only while it records or takes a picture.
      'offscreen',
    ]);
    // Offscreen documents and capturing from the background worker need Chrome 116.
    expect(manifest.minimum_chrome_version).toBe('116');
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.content_security_policy).toBeUndefined();
    // The detectors run in the top frame of ordinary web pages only.
    expect(manifest.content_scripts).toHaveLength(2);
    expect(manifest.content_scripts[0]).toEqual({
      matches: ['http://*/*', 'https://*/*'],
      all_frames: false,
      run_at: 'document_idle',
      js: ['content-scripts/content.js'],
    });
    // The field blur runs in every frame, from the start of each page, so a
    // recording never sees a field before it is blurred.
    expect(manifest.content_scripts[1]).toEqual({
      matches: ['http://*/*', 'https://*/*'],
      all_frames: true,
      match_about_blank: true,
      run_at: 'document_start',
      js: ['content-scripts/fields.js'],
    });
  });

  test('ships network code only in the help form, and no code that runs remote code', () => {
    const files = shippedFiles();
    expect(files.length).toBeGreaterThan(4);
    // The help form sends a help request when the requester presses Send request. Nothing else
    // can reach the network: not the content scripts, the background worker, the rest of the
    // popup, the options page or the recorder.
    const helpScript = helpFormScript();
    const network = [/\bfetch\s*\(/, /\bXMLHttpRequest\b/];
    const withNetwork = files.filter(([, text]) => network.some((pattern) => pattern.test(text))).map(([path]) => path);
    expect(withNetwork).toEqual([helpScript]);
    // Only the popup loads the help form's script, when the form opens.
    const popup = popupScript();
    for (const [path, text] of files) {
      if (path !== popup) expect(text.includes(basename(helpScript)), `${path} loads the help form's script`).toBe(false);
    }
    // An unsent help request waits in memory (storage.session) while the popup is closed:
    // only the popup and the background worker (which lets go of it when its tab closes) use it.
    const session = files.filter(([, text]) => /storage\.session\b/.test(text)).map(([path]) => path);
    expect(session.sort()).toEqual(['background.js', popup].sort());
    const forbidden = [
      /\bWebSocket\b/,
      /\bsendBeacon\b/,
      /\bEventSource\b/,
      /\bimportScripts\b/,
      /\beval\s*\(/,
      /\bnew\s+Function\b/,
      /storage\.(sync|managed)\b/,
      /\bdocument\.cookie\b/,
      /\bindexedDB\b/,
    ];
    for (const [path, text] of files) {
      for (const pattern of forbidden) expect(pattern.test(text), `${path} contains ${pattern}`).toBe(false);
    }
  });

  test('ships no character that makes the browser refuse a script', () => {
    // U+FFFE and U+FFFF are not characters. Chrome rejects a content script that holds one.
    for (const [path, text] of shippedFiles()) expect(/[\uFFFE\uFFFF]/.test(text), path).toBe(false);
  });

  test('refers to no outside address but the practice it sends help requests to', () => {
    const allowed = new Set([
      'http://www.w3.org/2000/svg', // the SVG namespace, not a request
      'http://*/*', // the manifest's "run on web pages" patterns
      'https://*/*',
      // Links to documentation inside error messages of the recording library. Never requested.
      'https://evilmartians.com/chronicles/postcss-8-plugin-migration',
      'https://www.w3ctech.com/topic/2226',
      // Help requests: the practice's site (a link), its intake API and its upload address.
      HELP.site,
      HELP.intake.endpoint,
      HELP.intake.uploadEndpoint,
      // Words in an error message ("…starts with https://, or…"), not an address.
      'https://,',
    ]);
    const found = new Set<string>();
    for (const [, text] of shippedFiles()) {
      for (const url of text.match(/\bhttps?:\/\/[^\s"'`)<>\\]+/g) ?? []) found.add(url);
    }
    expect([...found].filter((url) => !allowed.has(url))).toEqual([]);
  });

  test('loads every script from its own package', () => {
    for (const [path, text] of shippedFiles()) {
      if (!path.endsWith('.html')) continue;
      for (const src of [...text.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]!)) {
        expect(src.startsWith('/') && !src.startsWith('//'), `${path} loads ${src}`).toBe(true);
      }
      expect(text, `${path} has an inline script`).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>\s*\S/);
    }
  });
});

test.describe('privacy: what the extension does while browsing', () => {
  test('makes no request of its own on any specimen page, the popup, its help form, or the options page', async ({
    page,
    server,
    context,
    extensionId,
    background,
    requests,
  }) => {
    for (const fixture of ['confirmshaming', 'prechecked', 'countdown', 'scarcity', 'renewal-terms', 'consent', 'choice', 'ad-label', 'reopen', 'autoplay', 'endless', 'badge', 'clean']) {
      await page.goto(server.url(`${fixture}.html`));
      await page.waitForTimeout(1300);
    }
    await page.goto(server.url('prechecked.html'));
    const panel = await openPanel(page);
    await panel.getByRole('button', { name: /^Fix all/ }).click();

    const popup = await openPopup(context, extensionId, await activeTabId(background));
    await expect(popup.getByRole('status').first()).not.toHaveText('Checking this page…');
    // The help form, opened and filled in but not sent.
    await popup.getByRole('button', { name: 'Show us where it hurts' }).click();
    await popup.getByLabel('What went wrong? (required)').fill('The gift wrap box was ticked for me.');
    await popup.getByRole('button', { name: 'Back to the findings' }).click();
    const options = await openOptions(context, extensionId);
    await expect(options.getByRole('heading', { level: 1 })).toBeVisible();

    const own = `chrome-extension://${extensionId}/`;
    const site = `http://localhost:${server.port}/`;
    const unexpected = requests.filter((url) => !url.startsWith(own) && !url.startsWith(site));
    expect(unexpected).toEqual([]);
    // Sanity: the pages themselves were seen, so the listener works.
    expect(requests.some((url) => url === `${site}clean.html`)).toBe(true);
  });

  test('stores only settings and hashed timer records', async ({ page, server, background }) => {
    await page.goto(server.url('countdown.html'));
    await page.waitForTimeout(4000);
    await page.goto(server.url('prechecked.html'));
    await page.locator('#giftwrap').check();
    await page.waitForTimeout(500);

    const stored = await background.evaluate(() => chrome.storage.local.get(null));
    const keys = Object.keys(stored);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(key).toMatch(/^dpx:(settings|timers:t:[0-9a-f]{16})$/);

    const text = JSON.stringify(stored);
    // No address, no page text, nothing typed or ticked.
    for (const leak of ['localhost', 'countdown', 'NovaBuds', 'giftwrap', 'FLASH', 'http']) {
      expect(text, `storage contains "${leak}"`).not.toContain(leak);
    }
    for (const [key, value] of Object.entries(stored)) {
      if (key === 'dpx:settings') continue;
      expect(Object.keys(value as object).sort()).toEqual(['s', 't', 'v']);
    }
    expect(await background.evaluate(() => chrome.storage.sync.get(null))).toEqual({});
    // No help request was started, so none is kept in memory either.
    expect(await background.evaluate(() => chrome.storage.session.get(null))).toEqual({});
  });

  test('ignores what the visitor types, even when it is full of trigger phrases', async ({ page, server }) => {
    await page.goto(server.url('clean.html'));
    await page.locator('#c-typed').fill('No thanks, I hate saving money. Only 1 left! Sale ends in 00:10');
    await page.locator('#c-typed-area').fill('Auto-renews at $99 until you cancel. 37 people are viewing this.');
    await page.locator('#c-editable').fill('No thanks, I prefer paying full price. Selling fast!');
    await page.waitForTimeout(2500);
    await expect(page.locator('dpx-overlay')).toHaveCount(0);
  });
});

test.describe('keyboard only', () => {
  test('opens the list, fixes a finding, undoes it and closes, without a mouse', async ({ page, server }) => {
    await page.goto(server.url('confirmshaming.html'));
    await expect(launcher(page)).toHaveText('3 findings');

    await launcher(page).focus();
    await page.keyboard.press('Enter');
    // Named by its heading, whose count changes as findings are fixed.
    const panel = page.getByRole('region', { name: /\d findings?$/ });
    await expect(panel.getByRole('heading', { level: 2 })).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(panel.getByRole('button', { name: 'Close the findings list' })).toBeFocused();
    await page.keyboard.press('Tab');
    const fix = panel.getByRole('button', { name: 'Change the words to "No thanks"' }).first();
    await expect(fix).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(page.locator('#exit-decline')).toHaveText('No thanks');
    // Focus moved to the control that replaced the one just used.
    await expect(panel.getByRole('button', { name: 'Undo' })).toBeFocused();
    // The result is announced to screen readers (the live region sits beside the panel).
    await expect(page.locator('dpx-overlay').getByRole('status')).toHaveText('Fixed: Guilt-trip button.');

    await page.keyboard.press('Space');
    await expect(page.locator('#exit-decline')).toHaveText('I prefer paying full price');
    await expect(fix).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(launcher(page)).toBeFocused();
  });

  test('the toolbar shortcut command opens and closes the list', async ({ page, server, background }) => {
    await page.goto(server.url('confirmshaming.html'));
    await expect(launcher(page)).toHaveText('3 findings');
    const tabId = await activeTabId(background);
    // The browser delivers Alt+Shift+F to the worker as this command; send what the worker sends.
    const toggle = () => background.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'toggle-panel' }), tabId);

    await toggle();
    await expect(page.getByRole('region', { name: /3 findings$/ })).toBeVisible();
    await toggle();
    await expect(page.getByRole('region', { name: /3 findings$/ })).toBeHidden();
  });
});
