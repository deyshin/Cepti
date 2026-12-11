import { readFileSync } from 'node:fs';
import type { BrowserContext, Locator, Page, Request, Worker } from '@playwright/test';
import { child, childrenOf, floatOf, parseEbml, textOf, uintOf } from '../unit/helpers/ebml';
import { activeTabId, expect, openPopup, test, toolbarBadge } from './harness';

/**
 * "Show us where it hurts" with the real extension: the help page, the field
 * blur on a real page (frames, a frame from another site, a shadow root), the
 * recorder, the recording bar, the upload and the intake request.
 *
 * The practice's website and its storage are played by Playwright routes, so
 * nothing here reaches the internet. Every route answers only the extension's
 * own origin, as the real intake API does.
 */

interface HelpRules {
  intake: { endpoint: string; uploadEndpoint: string; uploadHosts: string[] };
}
const HELP = JSON.parse(readFileSync(new URL('../../src/rules/help.json', import.meta.url), 'utf8')) as HelpRules;

const UPLOAD_URL = 'https://vercel.com/api/blob/?pathname=recordings%2Ftest.webm&vercel-blob-delegation=one-time';
const RECORDING_ID = 'recordings/test.webm';
const CASE_NUMBER = 'AP-2650-KXQ7';
const STORY = 'The card fields do not say which one has a mistake.';

// ── The practice's website, played by routes ─────────────────────────────

interface StandIn {
  /** 'METHOD url' of every request to the practice or its storage, in order. */
  log: string[];
  /** The upload requests' form fields. */
  tickets: FormData[];
  /** The recordings as uploaded, with their content type. */
  uploads: { type: string; body: Buffer }[];
  /** The help requests' form fields. */
  requests: FormData[];
}

function formOf(request: Request): Promise<FormData> {
  const type = request.headers()['content-type'] ?? '';
  return new Response(Uint8Array.from(request.postDataBuffer() ?? []), { headers: { 'content-type': type } }).formData();
}

async function standIn(context: BrowserContext, extensionId: string): Promise<StandIn> {
  const cors = { 'access-control-allow-origin': `chrome-extension://${extensionId}`, vary: 'Origin' };
  const json = (body: unknown) => ({
    status: 200,
    headers: { ...cors, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const seen: StandIn = { log: [], tickets: [], uploads: [], requests: [] };
  const note = (request: Request) => seen.log.push(`${request.method()} ${request.url()}`);

  await context.route(HELP.intake.uploadEndpoint, async (route) => {
    note(route.request());
    seen.tickets.push(await formOf(route.request()));
    await route.fulfill(json({ ok: true, uploadUrl: UPLOAD_URL, recording: RECORDING_ID }));
  });
  await context.route(
    (url) => HELP.intake.uploadHosts.includes(url.hostname),
    async (route) => {
      note(route.request());
      seen.uploads.push({ type: route.request().headers()['content-type'] ?? '', body: route.request().postDataBuffer() ?? Buffer.alloc(0) });
      await route.fulfill(json({ pathname: RECORDING_ID }));
    },
  );
  await context.route(HELP.intake.endpoint, async (route) => {
    note(route.request());
    seen.requests.push(await formOf(route.request()));
    await route.fulfill(json({ ok: true, caseNumber: CASE_NUMBER, autoReply: 'no-email' }));
  });
  return seen;
}

/** Requests that left the computer: anything but the extension and the test pages. */
function outside(requests: string[], extensionId: string, port: number): string[] {
  const own = [`chrome-extension://${extensionId}/`, `http://localhost:${port}/`, `http://127.0.0.1:${port}/`, 'about:', 'blob:', 'data:'];
  return requests.filter((url) => !own.some((start) => url.startsWith(start)));
}

// ── The page and its fields ──────────────────────────────────────────────

/** What fields.html holds, by name: what must be blurred, and what must stay clear. */
function fieldsOf(page: Page): { blurred: Record<string, Locator>; clear: Record<string, Locator> } {
  const card = page.frameLocator('#f-card');
  return {
    blurred: {
      name: page.locator('#f-name'),
      email: page.locator('#f-email'),
      country: page.locator('#f-country'),
      'gift note': page.locator('#f-note'),
      'editable message': page.locator('#f-message'),
      'search, in a shadow root': page.locator('fern-search input'),
      'instructions, in a frame': page.frameLocator('#f-instructions').locator('textarea'),
      'card number, in a frame from another site': card.locator('#card-number'),
      'card expiry, in a frame from another site': card.locator('#card-expiry'),
      'security code, in a frame from another site': card.locator('#card-cvc'),
    },
    clear: {
      password: page.locator('#f-password'),
      'tick box': page.locator('#f-gift'),
      button: page.locator('#f-pay'),
    },
  };
}

async function filters(fields: Record<string, Locator>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, field] of Object.entries(fields)) out[name] = await field.evaluate((el) => getComputedStyle(el).filter);
  return out;
}

function every<T>(fields: Record<string, Locator>, value: T): Record<string, T> {
  return Object.fromEntries(Object.keys(fields).map((name) => [name, value]));
}

const BLURRED = expect.stringMatching(/^blur\(\d+(\.\d+)?px\)$/);

/** The promo code field, in a closed shadow root: only the page's own reference reaches it. */
function closedFieldFilter(page: Page): Promise<string> {
  return page.evaluate(() => getComputedStyle((window as unknown as { closedField: Element }).closedField).filter);
}

async function openFieldsPage(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await expect(page.frameLocator('#f-card').locator('#card-number')).toHaveValue('4242 4242 4242 4242');
  await expect(page.locator('fern-search input')).toHaveValue('mystery novels');
}

// ── The extension ────────────────────────────────────────────────────────

/** Opens the help page from the toolbar popup, for the tab in front. */
async function openHelp(context: BrowserContext, extensionId: string, background: Worker): Promise<{ help: Page; tabId: number }> {
  const tabId = await activeTabId(background);
  const popup = await openPopup(context, extensionId, tabId);
  const opened = context.waitForEvent('page', (candidate) => candidate.url().includes('/help.html'));
  await popup.getByRole('button', { name: 'Show us where it hurts' }).click();
  const help = await opened;
  await popup.close();
  await expect(help.getByRole('heading', { level: 1, name: 'Show us where it hurts' })).toBeVisible();
  await expect(help.getByRole('button', { name: 'Send request' })).toBeVisible();
  return { help, tabId };
}

function recordingFlag(background: Worker): Promise<Record<string, unknown>> {
  return background.evaluate(() => chrome.storage.local.get('dpx:recording'));
}

function offscreenDocuments(background: Worker): Promise<number> {
  return background.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length);
}

function recordingBar(page: Page): Locator {
  return page.getByRole('region', { name: 'Recording for your help request' });
}

/** Presses Start recording and waits until the page is recorded, or fails with the help page's reason. */
async function startRecording(help: Page, page: Page): Promise<void> {
  await help.getByRole('button', { name: 'Start recording' }).click();
  await expect(help.locator('#record-status')).toHaveText(/^Recording\./, { timeout: 15_000 });
  await expect(recordingBar(page)).toBeVisible();
}

// ── The recording ────────────────────────────────────────────────────────

const ID = {
  EBML: 0x1a45dfa3,
  DocType: 0x4282,
  Segment: 0x18538067,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Duration: 0x4489,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackType: 0x83,
  CodecID: 0x86,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  Cues: 0x1c53bb6b,
  Cluster: 0x1f43b675,
  Timestamp: 0xe7,
  SimpleBlock: 0xa3,
};

interface WebmSummary {
  docType: string;
  durationMs: number;
  tracks: { type: number; codec: string; width: number; height: number }[];
  clusters: number;
  blocks: number;
  /** When the last frame shows, in milliseconds from the start. */
  lastBlockMs: number;
  firstBlockIsKey: boolean;
  hasCues: boolean;
}

function readWebm(bytes: Uint8Array): WebmSummary {
  const [ebml, segment] = parseEbml(bytes);
  if (!ebml || !segment) throw new Error('not an EBML file');
  const info = child(segment, ID.Info);
  expect(uintOf(child(info, ID.TimestampScale))).toBe(1_000_000);
  const tracks = childrenOf(child(segment, ID.Tracks), ID.TrackEntry).map((entry) => {
    const video = child(entry, ID.Video);
    return {
      type: uintOf(child(entry, ID.TrackType)),
      codec: textOf(child(entry, ID.CodecID)),
      width: uintOf(child(video, ID.PixelWidth)),
      height: uintOf(child(video, ID.PixelHeight)),
    };
  });
  const clusters = childrenOf(segment, ID.Cluster);
  const blocks = clusters.flatMap((cluster) => childrenOf(cluster, ID.SimpleBlock));
  const lastCluster = clusters[clusters.length - 1];
  const lastBlock = lastCluster ? childrenOf(lastCluster, ID.SimpleBlock).pop() : undefined;
  // A SimpleBlock's time is a signed 16-bit offset from its cluster's, after the track number.
  const lastBlockMs =
    lastCluster && lastBlock
      ? uintOf(child(lastCluster, ID.Timestamp)) + new DataView(lastBlock.data!.buffer, lastBlock.data!.byteOffset + 1, 2).getInt16(0)
      : -1;
  return {
    docType: textOf(child(ebml, ID.DocType)),
    durationMs: floatOf(child(info, ID.Duration)),
    tracks,
    clusters: clusters.length,
    blocks: blocks.length,
    lastBlockMs,
    // A SimpleBlock is: track number (1 byte here), a 2-byte time, then flags. 0x80 marks a key frame.
    firstBlockIsKey: blocks[0] !== undefined && (blocks[0].data![3]! & 0x80) !== 0,
    hasCues: childrenOf(segment, ID.Cues).length === 1,
  };
}

type Region = { x: number; y: number; width: number; height: number };

/**
 * Runs in the help page: draws the preview at `time` and measures, in each
 * region, how much neighboring pixels differ (the mean step in brightness).
 * Text has sharp steps; blurred text has almost none.
 */
async function sharpnessAt(video: HTMLVideoElement, { time, regions }: { time: number; regions: Record<string, Region> }) {
  await new Promise<void>((resolve) => {
    video.addEventListener('seeked', () => resolve(), { once: true });
    video.currentTime = time;
  });
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 1000);
    video.requestVideoFrameCallback(() => {
      clearTimeout(timer);
      resolve();
    });
  });
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(video, 0, 0);
  const out: Record<string, number> = {};
  for (const [name, r] of Object.entries(regions)) {
    const { data } = context.getImageData(r.x, r.y, r.width, r.height);
    const lum = (i: number) => 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
    let sum = 0;
    let count = 0;
    for (let y = 0; y < r.height; y += 1) {
      for (let x = 1; x < r.width; x += 1) {
        const i = (y * r.width + x) * 4;
        sum += Math.abs(lum(i) - lum(i - 4));
        count += 1;
      }
    }
    out[name] = sum / count;
  }
  return out as Record<'label' | 'password' | 'name' | 'email' | 'note' | 'card number' | 'promo code', number>;
}

// ── Tests ────────────────────────────────────────────────────────────────

test.describe('Show us where it hurts', () => {
  test.use({ allowCapture: true });

  test('records the page with its fields blurred, then sends exactly what the requester checked', async ({
    page,
    server,
    context,
    background,
    extensionId,
    requests,
  }) => {
    const sent = await standIn(context, extensionId);
    const address = server.url('fields.html');
    await openFieldsPage(page, address);
    const fields = fieldsOf(page);
    expect(await filters({ ...fields.blurred, ...fields.clear })).toEqual(every({ ...fields.blurred, ...fields.clear }, 'none'));
    expect(await closedFieldFilter(page)).toBe('none');

    const { help, tabId } = await openHelp(context, extensionId, background);
    await expect(help.getByText(address, { exact: true })).toBeVisible();
    await expect(help.getByLabel('Where it happened (optional)')).toHaveValue(address);
    await expect(help.getByLabel('Your device, browser and tools (optional)')).toHaveValue(/\S/);
    await help.getByLabel('Tell us what happened (required)').fill(STORY);

    await startRecording(help, page);
    const bar = recordingBar(page);
    await expect.poll(() => filters(fields.blurred)).toEqual(every(fields.blurred, BLURRED));
    expect(await closedFieldFilter(page)).toEqual(BLURRED);
    expect(await filters(fields.clear)).toEqual(every(fields.clear, 'none'));
    expect(await toolbarBadge(background, tabId)).toBe('REC');
    await expect(help.locator('#record-status')).toContainText('Recording.');
    // While it records, the extension keeps two tab numbers and a time. Nothing about the page.
    const flag = (await recordingFlag(background))['dpx:recording'] as Record<string, unknown>;
    expect(Object.keys(flag).sort()).toEqual(['helpTabId', 'startedAt', 'tabId']);
    expect(flag.tabId).toBe(tabId);

    // A new page in the recorded tab is blurred from its start, and the bar comes back.
    await page.waitForTimeout(1500);
    await page.goto(server.url('clean.html'));
    await expect(bar).toBeVisible();
    await expect(bar).toContainText('Recording for your help request');
    await expect.poll(() => page.locator('#c-typed').evaluate((el) => getComputedStyle(el).filter)).toMatch(/^blur\(/);
    await page.waitForTimeout(1500);

    await bar.getByRole('button', { name: 'Stop recording' }).click();
    await expect(bar).toBeHidden();
    await expect(page.locator('#c-typed')).toHaveCSS('filter', 'none');
    expect(await recordingFlag(background)).toEqual({});
    expect(await toolbarBadge(background, tabId)).not.toBe('REC');

    // Back on the help page, the recording waits to be checked.
    await expect(help.getByRole('heading', { name: 'Check your recording' })).toBeFocused();
    await expect(help.locator('#record-status')).toHaveText('Recording stopped.');
    const video = help.locator('#preview-video');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
    const fullSeconds = Number(await help.getByRole('slider', { name: 'End at' }).getAttribute('max'));
    expect(fullSeconds).toBeGreaterThanOrEqual(3);
    // The recorder is done with: its offscreen document is closed.
    await expect.poll(() => offscreenDocuments(background)).toBe(0);

    // Trim the last second off, with the keyboard.
    const end = help.getByRole('slider', { name: 'End at' });
    await end.focus();
    await help.keyboard.press('ArrowLeft');
    await expect(end).toHaveAttribute('aria-valuetext', `${fullSeconds - 1} seconds`);
    const trimmedMs = (fullSeconds - 1) * 1000;
    await expect(help.locator('#send-list')).toContainText(`Your recording (0:0${fullSeconds - 1})`);

    // Nothing has left the computer yet.
    expect(outside(requests, extensionId, server.port)).toEqual([]);
    expect(sent.log).toEqual([]);

    await help.getByRole('button', { name: 'Send request' }).click();
    await expect(help.getByRole('heading', { name: 'Thank you. We got your request.' })).toBeFocused();
    await expect(help.locator('.case')).toHaveText(CASE_NUMBER);

    // First a one-time upload address, then the recording straight to storage, then the request.
    expect(sent.log).toEqual([`POST ${HELP.intake.uploadEndpoint}`, `PUT ${UPLOAD_URL}`, `POST ${HELP.intake.endpoint}`]);
    expect(outside(requests, extensionId, server.port)).toEqual([HELP.intake.uploadEndpoint, UPLOAD_URL, HELP.intake.endpoint]);

    const [upload] = sent.uploads;
    const [ticket] = sent.tickets;
    expect(upload!.type).toBe('video/webm');
    expect(Object.fromEntries(ticket!.entries())).toEqual({
      type: 'video/webm',
      size: String(upload!.body.length),
      seconds: String(fullSeconds - 1),
    });

    // The file is the trimmed recording: a WebM with one video track and no sound.
    const webm = readWebm(upload!.body);
    expect(webm.docType).toBe('webm');
    // It ends where the requester trimmed it, and starts at the first frame (a few milliseconds in).
    expect(webm.durationMs).toBeLessThanOrEqual(trimmedMs);
    expect(webm.durationMs).toBeGreaterThan(trimmedMs - 500);
    expect(webm.tracks).toHaveLength(1);
    expect(webm.tracks[0]).toMatchObject({ type: 1, codec: expect.stringMatching(/^V_VP[89]$/) });
    // The tab at its own size (the test window is 1280 by 800): not enlarged, no black bars.
    expect(webm.tracks[0]).toMatchObject({ width: 1280, height: 800 });
    expect(webm.firstBlockIsKey).toBe(true);
    expect(webm.hasCues).toBe(true);
    // Pictures all the way through: a still page is still drawn about once a second.
    expect(webm.blocks).toBeGreaterThanOrEqual(2);
    expect(webm.lastBlockMs).toBeGreaterThan(webm.durationMs - 2000);

    // The help request: the intake API's field names, from the extension, pointing at the recording.
    const [request] = sent.requests;
    expect(Object.fromEntries(request!.entries())).toEqual({
      mode: 'story',
      story: STORY,
      'p1-where': address,
      'p1-setup': expect.stringMatching(/\S/),
      meet: 'none',
      // Updates need an email address, and none was given.
      builder: 'private',
      credit: 'none',
      channel: 'extension',
      recording: RECORDING_ID,
    });
  });

  test('the recording itself never shows what is in a field, from its first frame to its last', async ({
    page,
    server,
    context,
    background,
    extensionId,
  }) => {
    await openFieldsPage(page, server.url('fields.html'));
    // Where words are drawn, in page pixels (the recording is the tab at its own size):
    // labels stay sharp; what is in the fields must not be.
    const box = async (selector: string, frame?: string) => {
      const scope = frame ? page.frameLocator(frame) : page;
      const b = (await scope.locator(selector).boundingBox())!;
      // The text inside a field starts after its padding; stay within the field's middle.
      return { x: Math.round(b.x + 6), y: Math.round(b.y + b.height * 0.25), width: Math.round(Math.min(b.width - 12, 160)), height: Math.round(b.height * 0.5) };
    };
    const regions = {
      label: await box('label[for="f-name"]'),
      // Never blurred: its dots are the check that sharp marks in a field do show up.
      password: await box('#f-password'),
      name: await box('#f-name'),
      email: await box('#f-email'),
      note: await box('#f-note'),
      // Playwright gives boxes in a frame in the page's pixels already.
      'card number': await box('#card-number', '#f-card'),
      'promo code': await page.evaluate(() => {
        const b = (window as unknown as { closedField: Element }).closedField.getBoundingClientRect();
        return { x: Math.round(b.x + 6), y: Math.round(b.y + b.height * 0.25), width: Math.round(Math.min(b.width - 12, 160)), height: Math.round(b.height * 0.5) };
      }),
    };
    const { help } = await openHelp(context, extensionId, background);
    await startRecording(help, page);
    await page.waitForTimeout(2000);
    await recordingBar(page).getByRole('button', { name: 'Stop recording' }).click();
    const video = help.locator('#preview-video');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
    const [duration, width, height] = await video.evaluate((v: HTMLVideoElement) => [v.duration, v.videoWidth, v.videoHeight]);
    // Every region is on screen, so in the recording.
    for (const [name, r] of Object.entries(regions)) {
      expect(r.x + r.width <= width && r.y + r.height <= height && r.width > 20 && r.height > 5, `${name} is on screen`).toBe(true);
    }

    for (const time of [0, duration / 2, Math.max(0, duration - 0.2)]) {
      const sharpness = await video.evaluate(sharpnessAt, { time, regions });
      if (process.env.SHOW_SHARPNESS) console.log(time.toFixed(2), JSON.stringify(sharpness));
      // Words on the page, and the password's dots: edges. Words in fields: none left.
      expect(sharpness.label, `label at ${time.toFixed(1)} s`).toBeGreaterThan(8);
      expect(sharpness.password, `password dots at ${time.toFixed(1)} s`).toBeGreaterThan(sharpness.label / 4);
      for (const field of ['name', 'email', 'note', 'card number', 'promo code'] as const) {
        expect(sharpness[field], `${field} at ${time.toFixed(1)} s`).toBeLessThan(sharpness.label / 4);
      }
    }
  });

  test('takes a picture of the page with its fields blurred, and sends it without a recording', async ({
    page,
    server,
    context,
    background,
    extensionId,
  }) => {
    const sent = await standIn(context, extensionId);
    await openFieldsPage(page, server.url('fields.html'));
    const fields = fieldsOf(page);
    const { help } = await openHelp(context, extensionId, background);

    await help.getByRole('button', { name: 'Take a picture of the page' }).click();
    const picture = help.getByRole('img', { name: 'Picture 1, of the page' });
    await expect(picture).toBeVisible();
    await expect(help.locator('#pictures-status')).toHaveText('Picture 1 added.');
    // The tab at its own size.
    expect(await picture.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([1280, 800]);
    // The page is clear again once the picture is taken, and the recorder is gone.
    expect(await filters(fields.blurred)).toEqual(every(fields.blurred, 'none'));
    expect(await closedFieldFilter(page)).toBe('none');
    await expect.poll(() => offscreenDocuments(background)).toBe(0);

    await help.getByLabel('Tell us what happened (required)').fill('The error message is under the card fields.');
    await help.getByRole('button', { name: 'Send request' }).click();
    await expect(help.getByRole('heading', { name: 'Thank you. We got your request.' })).toBeFocused();

    expect(sent.log).toEqual([`POST ${HELP.intake.endpoint}`]);
    const files = sent.requests[0]!.getAll('files') as File[];
    expect(files).toHaveLength(1);
    expect(files[0]!.type).toBe('image/jpeg');
    expect(files[0]!.size).toBeGreaterThan(1000);
    expect(sent.requests[0]!.has('recording')).toBe(false);
  });

  test('stops when the recorded tab closes, and keeps what was recorded', async ({ page, server, context, background, extensionId }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const { help } = await openHelp(context, extensionId, background);
    await startRecording(help, page);
    await page.waitForTimeout(1500);
    await page.close();

    await expect(help.locator('#record-status')).toHaveText("Recording stopped because the page's tab closed.");
    await expect(help.getByRole('heading', { name: 'Check your recording' })).toBeVisible();
    expect(await recordingFlag(background)).toEqual({});
  });

  test('stops from the toolbar popup, which says which tab is recorded', async ({ page, server, context, background, extensionId }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const { help, tabId } = await openHelp(context, extensionId, background);
    await startRecording(help, page);

    const popup = await openPopup(context, extensionId, tabId);
    await expect(popup.getByText('This page is being recorded for your help request.')).toBeVisible();
    await popup.getByRole('button', { name: 'Stop recording' }).click();
    await expect(popup.getByRole('button', { name: 'Stop recording' })).toBeHidden();

    await expect(recordingBar(page)).toBeHidden();
    await expect(help.locator('#record-status')).toHaveText('Recording stopped.');
    await expect(help.getByRole('heading', { name: 'Check your recording' })).toBeVisible();
  });

  test('stops and unblurs the page when the help page closes mid-recording', async ({ page, server, context, background, extensionId }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const fields = fieldsOf(page);
    const { help } = await openHelp(context, extensionId, background);
    await startRecording(help, page);
    await expect.poll(() => filters(fields.blurred)).toEqual(every(fields.blurred, BLURRED));

    await help.close();
    await expect(recordingBar(page)).toBeHidden();
    await expect.poll(() => filters(fields.blurred)).toEqual(every(fields.blurred, 'none'));
    expect(await closedFieldFilter(page)).toBe('none');
    expect(await recordingFlag(background)).toEqual({});
    await expect.poll(() => offscreenDocuments(background)).toBe(0);
  });

  test('the recording bar is reachable by keyboard, last on the page', async ({ page, server, context, background, extensionId }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const { help } = await openHelp(context, extensionId, background);
    await startRecording(help, page);
    const stop = recordingBar(page).getByRole('button', { name: 'Stop recording' });

    // From the last control of the page, one Tab reaches the bar's button.
    await page.locator('#f-pay').focus();
    await page.keyboard.press('Tab');
    await expect(stop).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(help.locator('#record-status')).toHaveText('Recording stopped.');
  });
});

test.describe('Show us where it hurts: the recording bar and the help page for keyboard and screen', () => {
  test.use({ allowCapture: true });

  test('the recording bar moves out of the way of what the keyboard is on', async ({ page, server, context, background, extensionId }) => {
    await openFieldsPage(page, server.url('fields.html'));
    // A control in the corner where the bar sits, as on a page with a chat button there.
    await page.evaluate(() => {
      const corner = document.createElement('button');
      corner.id = 'corner';
      corner.textContent = 'Chat with us';
      corner.style.cssText = 'position: fixed; left: 20px; bottom: 20px; padding: 10px 16px;';
      document.body.append(corner);
    });
    const { help } = await openHelp(context, extensionId, background);
    await startRecording(help, page);
    const bar = recordingBar(page);
    const height = page.viewportSize()!.height;
    expect((await bar.boundingBox())!.y).toBeGreaterThan(height / 2);

    await page.locator('#corner').focus();
    await expect.poll(async () => (await bar.boundingBox())!.y).toBeLessThan(height / 2);
    await page.locator('#f-name').focus();
    await expect.poll(async () => (await bar.boundingBox())!.y).toBeGreaterThan(height / 2);
    await bar.getByRole('button', { name: 'Stop recording' }).click();
  });

  test('the help page has named headings in order, named controls, big enough targets and a visible focus ring', async ({
    page,
    server,
    context,
    background,
    extensionId,
  }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const { help } = await openHelp(context, extensionId, background);
    await expect(help).toHaveTitle('Show us where it hurts: a help request to Accessibility Practice');
    await expect(help.locator('html')).toHaveAttribute('lang', 'en');
    await expect(help.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(help.getByRole('main')).toBeVisible();

    // No heading level is skipped on the way down.
    const levels = await help.locator('h1, h2, h3, h4, h5, h6').evaluateAll((headings) =>
      headings.filter((h) => (h as HTMLElement).offsetParent !== null).map((h) => Number(h.tagName[1])),
    );
    expect(levels[0]).toBe(1);
    for (let i = 1; i < levels.length; i += 1) expect(levels[i]! - levels[i - 1]!, `heading ${i}`).toBeLessThanOrEqual(1);

    // Every visible control has a name, and buttons, tick boxes and radio buttons are at least 24 by 24.
    const controls = await help.locator('button, input, select, textarea, a[href]').evaluateAll((elements) =>
      elements
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => {
          const box = el.getBoundingClientRect();
          const labelled = (el as HTMLInputElement).labels?.length ?? 0;
          const named = Boolean(labelled || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.textContent?.trim());
          return { what: `${el.tagName.toLowerCase()}#${el.id}`, type: el.getAttribute('type') ?? '', named, width: box.width, height: box.height };
        }),
    );
    expect(controls.length).toBeGreaterThan(20);
    for (const control of controls) {
      expect(control.named, `${control.what} has no name`).toBe(true);
      if (control.what.startsWith('button') || ['checkbox', 'radio'].includes(control.type)) {
        expect(control.width, control.what).toBeGreaterThanOrEqual(24);
        expect(control.height, control.what).toBeGreaterThanOrEqual(24);
      }
    }

    // Keyboard focus is clearly drawn.
    await help.getByLabel('Tell us what happened (required)').focus();
    await help.keyboard.press('Tab');
    const outline = await help.evaluate(() => {
      const style = getComputedStyle(document.activeElement!);
      return { width: Number.parseFloat(style.outlineWidth), style: style.outlineStyle };
    });
    expect(outline.style).toBe('solid');
    expect(outline.width).toBeGreaterThanOrEqual(2);

    // Sending with no story: the summary takes focus and its link leads to the field.
    await help.getByRole('button', { name: 'Send request' }).focus();
    await help.keyboard.press('Enter');
    const summary = help.locator('.error-summary');
    await expect(summary).toBeFocused();
    await expect(summary.getByRole('heading')).toHaveText('One answer needs a look');
    await summary.getByRole('link').first().focus();
    await help.keyboard.press('Enter');
    await expect(help.getByLabel('Tell us what happened (required)')).toBeFocused();
  });

  test('the help page fits a narrow window without scrolling sideways', async ({ page, server, context, background, extensionId }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const { help } = await openHelp(context, extensionId, background);
    // 320 CSS pixels wide: a 1280-pixel window zoomed to 400%.
    await help.setViewportSize({ width: 320, height: 640 });
    // With the follow-up questions open too.
    await help.getByRole('radio', { name: 'By video or phone call' }).check();
    await help.getByRole('radio', { name: 'A full name with a link' }).check();
    await expect(help.getByLabel('Full name to show (required)')).toBeVisible();
    const overflow = await help.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('Show us where it hurts, without the toolbar button', () => {
  test('asks the requester to press the toolbar button before it records or takes a picture', async ({
    page,
    server,
    context,
    background,
    extensionId,
    requests,
  }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const fields = fieldsOf(page);
    const { help } = await openHelp(context, extensionId, background);

    const howTo = (action: string, button: string) =>
      new RegExp(
        `^To ${action}, go to the page, press the .+ button in your browser's toolbar, and choose Show us where it hurts\\. You'll come back here\\. Then press ${button} again\\.$`,
      );
    await help.getByRole('button', { name: 'Start recording' }).click();
    await expect(help.locator('#record-status')).toHaveText(howTo('record', 'Start recording'));
    await help.getByRole('button', { name: 'Take a picture of the page' }).click();
    await expect(help.locator('#pictures-status')).toHaveText(howTo('take a picture', 'Take a picture of the page'));

    expect(await filters(fields.blurred)).toEqual(every(fields.blurred, 'none'));
    expect(await recordingFlag(background)).toEqual({});
    expect(await offscreenDocuments(background)).toBe(0);
    expect(outside(requests, extensionId, server.port)).toEqual([]);
  });
});
