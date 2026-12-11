import { readFileSync } from 'node:fs';
import type { BrowserContext, Locator, Page, Request, Worker } from '@playwright/test';
import { child, childrenOf, floatOf, parseEbml, textOf, uintOf } from '../unit/helpers/ebml';
import { activeTabId, expect, openPopup, test, toolbarBadge } from './harness';

/**
 * "Show us where it hurts" with the real extension: the help form in the
 * toolbar popup, the field blur on a real page (frames, a frame from another
 * site, a shadow root), the recorder, the recording bar, the request kept
 * while the popup is closed, the upload and the intake request.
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

/**
 * Opens the toolbar popup for the tab in front, and its help form. Playwright
 * cannot press the toolbar button, so the popup opens in a tab of its own
 * (`openPopup`); there it never closes itself.
 */
async function openHelp(context: BrowserContext, extensionId: string, background: Worker): Promise<{ help: Page; tabId: number }> {
  const page = context.pages()[0]!;
  const tabId = await activeTabId(background);
  const help = await openPopup(context, extensionId, tabId);
  // Sizing the popup's tab sized the whole window, and so the page's tab: give
  // the window back to the page, whose size a recording of it has. (Playwright
  // skips a size the page has already, hence the step.)
  await page.setViewportSize({ width: 1279, height: 800 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await help.getByRole('button', { name: 'Show us where it hurts' }).click();
  await expect(help.getByRole('heading', { level: 2, name: 'Show us where it hurts' })).toBeFocused();
  await expect(help.getByRole('button', { name: 'Send request' })).toBeVisible();
  return { help, tabId };
}

function recordingFlag(background: Worker): Promise<Record<string, unknown>> {
  return background.evaluate(() => chrome.storage.local.get('dpx:recording'));
}

/** What the extension keeps in memory for unsent help requests: the request of each tab, and its pictures. */
function kept(background: Worker): Promise<Record<string, unknown>> {
  return background.evaluate(() => chrome.storage.session.get(null));
}

function offscreenDocuments(background: Worker): Promise<number> {
  return background.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length);
}

function recordingBar(page: Page): Locator {
  return page.getByRole('region', { name: 'Recording for your help request' });
}

/**
 * Presses Record this tab and waits until the page is recorded, or fails with
 * the form's reason. The real popup opens over the page, which stays in front:
 * so does the page here, while the popup's tab is pressed behind it. (A tab
 * behind another is captured at the size of the one in front.)
 */
async function startRecording(help: Page, page: Page): Promise<void> {
  await page.bringToFront();
  await help.getByRole('button', { name: 'Record this tab' }).click();
  await expect(help.locator('#record-status')).toHaveText(/^Recording this tab\./, { timeout: 15_000 });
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
 * Runs in the popup: draws the preview at `time` and measures, in each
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
    // Filled in, folded away under More choices.
    await help.getByText('More choices').click();
    await expect(help.getByLabel('Page', { exact: true })).toHaveValue(address);
    await expect(help.getByLabel('Your device, browser and tools')).toHaveValue(/\S/);
    await help.getByLabel('What went wrong? (required)').fill(STORY);

    await startRecording(help, page);
    const bar = recordingBar(page);
    await expect.poll(() => filters(fields.blurred)).toEqual(every(fields.blurred, BLURRED));
    expect(await closedFieldFilter(page)).toEqual(BLURRED);
    expect(await filters(fields.clear)).toEqual(every(fields.clear, 'none'));
    expect(await toolbarBadge(background, tabId)).toBe('REC');
    // While it records, the extension keeps a tab number and a time. Nothing about the page.
    const flag = (await recordingFlag(background))['dpx:recording'] as Record<string, unknown>;
    expect(Object.keys(flag).sort()).toEqual(['startedAt', 'tabId']);
    expect(flag.tabId).toBe(tabId);
    // The request waits in memory for the popup to open again, saying it has a recording.
    const draft = (await kept(background))[`dpx:help:${tabId}`] as { recording: boolean; open: boolean; answers: { story: string } };
    expect(draft).toMatchObject({ recording: true, open: true, answers: { story: STORY } });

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

    // Back in the popup, the recording waits to be checked.
    await expect(help.getByRole('heading', { name: 'Your recording' })).toBeFocused();
    await expect(help.locator('#record-status')).toHaveText('Recording stopped.');
    await expect(help.getByText('Only text boxes are blurred.', { exact: false })).toBeVisible();
    const video = help.locator('#preview-video');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
    const end = help.getByRole('slider', { name: 'End', exact: true });
    const fullSeconds = Number(await end.getAttribute('max'));
    expect(fullSeconds).toBeGreaterThanOrEqual(3);
    // The recorder holds it until the request is sent or deleted: the popup may close meanwhile.
    expect(await offscreenDocuments(background)).toBe(1);

    // Trim the last second off, with the keyboard.
    await end.focus();
    await help.keyboard.press('ArrowLeft');
    await expect(end).toHaveAttribute('aria-valuetext', `${fullSeconds - 1} seconds`);
    const trimmedMs = (fullSeconds - 1) * 1000;
    await expect(help.locator('#send-summary')).toContainText(`a 0:0${fullSeconds - 1} recording`);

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

    // Sent: the recorder lets go, and only the case number is kept, until Done.
    await expect.poll(() => offscreenDocuments(background)).toBe(0);
    const receipt = (await kept(background))[`dpx:help:${tabId}`] as { sent: unknown; answers: { story: string } };
    expect(receipt.sent).toEqual({ caseNumber: CASE_NUMBER, autoReply: 'no-email', email: '' });
    expect(receipt.answers.story).toBe('');
    await help.getByRole('button', { name: 'Done' }).click();
    await expect(help.getByRole('button', { name: 'Show us where it hurts' })).toBeFocused();
    expect(await kept(background)).toEqual({});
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
    const { help, tabId } = await openHelp(context, extensionId, background);

    // As with the real popup, the page stays in front.
    await page.bringToFront();
    await help.getByRole('button', { name: 'Take a picture' }).click();
    const picture = help.getByRole('img', { name: 'Picture 1, of the page' });
    await expect(picture).toBeVisible();
    await expect(help.locator('#pictures-status')).toHaveText('Picture 1 added.');
    await expect(help.getByText('Only text boxes are blurred.', { exact: false })).toBeVisible();
    // The tab at its own size.
    expect(await picture.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([1280, 800]);
    // The page is clear again once the picture is taken, and the recorder is gone.
    expect(await filters(fields.blurred)).toEqual(every(fields.blurred, 'none'));
    expect(await closedFieldFilter(page)).toBe('none');
    await expect.poll(() => offscreenDocuments(background)).toBe(0);
    // Kept in memory with the request, apart from its words.
    const pictures = (await kept(background))[`dpx:help-pictures:${tabId}`] as { dataUrl: string }[];
    expect(pictures).toHaveLength(1);
    expect(pictures[0]!.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);

    await help.getByLabel('What went wrong? (required)').fill('The error message is under the card fields.');
    await help.getByRole('button', { name: 'Send request' }).click();
    await expect(help.getByRole('heading', { name: 'Thank you. We got your request.' })).toBeFocused();

    expect(sent.log).toEqual([`POST ${HELP.intake.endpoint}`]);
    const files = sent.requests[0]!.getAll('files') as File[];
    expect(files).toHaveLength(1);
    expect(files[0]!.type).toBe('image/jpeg');
    expect(files[0]!.size).toBeGreaterThan(1000);
    expect(sent.requests[0]!.has('recording')).toBe(false);
    expect((await kept(background))[`dpx:help-pictures:${tabId}`]).toEqual([]);
  });

  test('the popup closes for the recording, and opens again on the form, with the recording to check', async ({
    page,
    server,
    context,
    background,
    extensionId,
  }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const { help, tabId } = await openHelp(context, extensionId, background);
    await help.getByLabel('What went wrong? (required)').fill(STORY);
    await startRecording(help, page);
    // What the real popup does: it closes as the recording starts.
    await help.close();
    await page.waitForTimeout(1500);

    await recordingBar(page).getByRole('button', { name: 'Stop recording' }).click();
    await expect(recordingBar(page)).toBeHidden();
    // The extension opens its popup again by itself, on the recorded tab.
    await expect
      .poll(() => background.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['POPUP'] })).length))
      .toBe(1);
    await expect(page.getByRole('region', { name: 'Your help request' })).toHaveCount(0);

    // Opened again, the popup is back on the form: the words, and the recording to check.
    // (Which of its headings has the focus depends on whether the popup that opened by itself took the recording first.)
    const again = await openPopup(context, extensionId, tabId);
    await expect(again.getByRole('heading', { level: 2, name: 'Show us where it hurts' })).toBeVisible();
    await expect(again.getByLabel('What went wrong? (required)')).toHaveValue(STORY);
    await expect(again.getByRole('heading', { name: 'Your recording' })).toBeVisible();
    await expect.poll(() => again.locator('#preview-video').evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
    expect(await offscreenDocuments(background)).toBe(1);

    // Back to the findings: the request waits there, unsent.
    await again.getByRole('button', { name: 'Back to the findings' }).click();
    await expect(again.getByRole('button', { name: 'Continue your help request' })).toBeFocused();
    await expect(again.getByText('Your help request is not sent yet.')).toBeVisible();
    const later = await openPopup(context, extensionId, tabId);
    await expect(later.getByRole('status').first()).not.toHaveText('Checking this page…');
    await expect(later.getByRole('button', { name: 'Continue your help request' })).toBeVisible();
    await later.getByRole('button', { name: 'Continue your help request' }).click();
    await expect(later.getByLabel('What went wrong? (required)')).toHaveValue(STORY);
  });

  test('where the popup cannot open by itself, the page says where the recording is', async ({
    page,
    server,
    context,
    background,
    extensionId,
  }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const { help, tabId } = await openHelp(context, extensionId, background);
    await help.getByLabel('What went wrong? (required)').fill(STORY);
    await startRecording(help, page);
    await help.close();
    // The requester moved on to another tab, and stops from its popup: that
    // popup shows the other tab, and none opens over the recorded one.
    const other = await context.newPage();
    await other.goto(server.url('clean.html'));
    const otherPopup = await openPopup(context, extensionId, await activeTabId(background));
    await otherPopup.getByRole('button', { name: 'Stop recording' }).click();
    await expect(otherPopup.getByRole('button', { name: 'Stop recording' })).toBeHidden();
    await otherPopup.close();
    await page.bringToFront();
    const note = page.getByRole('region', { name: 'Your help request' });
    await expect(note).toContainText('Your recording is saved. To check it and send it, press the Cepti button in the toolbar.');
    expect(await background.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['POPUP'] })).length)).toBe(0);

    // The popup shows it, and the note goes.
    const again = await openPopup(context, extensionId, tabId);
    await expect(again.getByRole('heading', { name: 'Your recording' })).toBeVisible();
    await expect(note).toHaveCount(0);
  });

  test('stops when the recorded tab closes, and lets go of its request', async ({ page, server, context, background, extensionId }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const { help, tabId } = await openHelp(context, extensionId, background);
    await help.getByLabel('What went wrong? (required)').fill(STORY);
    await startRecording(help, page);
    expect(Object.keys(await kept(background))).toContain(`dpx:help:${tabId}`);
    await page.waitForTimeout(1000);
    await page.close();

    await expect.poll(() => recordingFlag(background)).toEqual({});
    await expect.poll(() => kept(background)).toEqual({});
    await expect.poll(() => offscreenDocuments(background)).toBe(0);
  });

  test('stops from the popup of another tab, which says a tab is recorded', async ({ page, server, context, background, extensionId }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const { help } = await openHelp(context, extensionId, background);
    await startRecording(help, page);

    const other = await context.newPage();
    await other.goto(server.url('clean.html'));
    const popup = await openPopup(context, extensionId, await activeTabId(background));
    await expect(popup.getByText('Another tab is being recorded for your help request.')).toBeVisible();
    await popup.getByRole('button', { name: 'Stop recording' }).click();
    await expect(popup.getByRole('button', { name: 'Stop recording' })).toBeHidden();
    await expect(popup.getByText('Recording stopped. Your help request is on the tab you recorded.')).toBeFocused();

    await expect(recordingBar(page)).toBeHidden();
    await expect(help.locator('#record-status')).toHaveText('Recording stopped.');
    await expect(help.getByRole('heading', { name: 'Your recording' })).toBeVisible();
  });

  test('deleting the request mid-recording stops it, unblurs the page and keeps nothing', async ({
    page,
    server,
    context,
    background,
    extensionId,
  }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const fields = fieldsOf(page);
    const { help } = await openHelp(context, extensionId, background);
    await help.getByLabel('What went wrong? (required)').fill(STORY);
    await startRecording(help, page);
    await expect.poll(() => filters(fields.blurred)).toEqual(every(fields.blurred, BLURRED));

    await help.getByRole('button', { name: 'Delete this request' }).click();
    await help.getByRole('button', { name: 'Yes, delete' }).click();
    await expect(help.getByRole('button', { name: 'Show us where it hurts' })).toBeFocused();
    await expect(recordingBar(page)).toBeHidden();
    await expect.poll(() => filters(fields.blurred)).toEqual(every(fields.blurred, 'none'));
    expect(await closedFieldFilter(page)).toBe('none');
    expect(await recordingFlag(background)).toEqual({});
    await expect.poll(() => offscreenDocuments(background)).toBe(0);
    expect(await kept(background)).toEqual({});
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

test.describe('Show us where it hurts: the recording bar and the help form for keyboard and screen', () => {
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

  test('the help form has named headings in order, named controls, big enough targets and a visible focus ring', async ({
    page,
    server,
    context,
    background,
    extensionId,
  }) => {
    await openFieldsPage(page, server.url('fields.html'));
    const { help } = await openHelp(context, extensionId, background);
    await expect(help.locator('html')).toHaveAttribute('lang', 'en');
    await expect(help.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(help.getByRole('main')).toHaveCount(1);
    await expect(help.getByRole('main')).toBeVisible();
    await help.getByText('More choices').click();
    await help.getByText('Your privacy').click();

    // No heading level is skipped on the way down.
    const levels = await help.locator('h1, h2, h3, h4, h5, h6').evaluateAll((headings) =>
      headings.filter((h) => (h as HTMLElement).offsetParent !== null).map((h) => Number(h.tagName[1])),
    );
    expect(levels[0]).toBe(1);
    for (let i = 1; i < levels.length; i += 1) expect(levels[i]! - levels[i - 1]!, `heading ${i}`).toBeLessThanOrEqual(1);

    // Every visible control has a name, and buttons, tick boxes and radio buttons are at least 24 by 24.
    const controls = await help.locator('button, input, select, textarea, a[href], summary').evaluateAll((elements) =>
      elements
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => {
          const box = el.getBoundingClientRect();
          const labelled = (el as HTMLInputElement).labels?.length ?? 0;
          const named = Boolean(labelled || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.textContent?.trim());
          return { what: `${el.tagName.toLowerCase()}#${el.id}`, type: el.getAttribute('type') ?? '', named, width: box.width, height: box.height };
        }),
    );
    expect(controls.length).toBeGreaterThan(15);
    for (const control of controls) {
      expect(control.named, `${control.what} has no name`).toBe(true);
      if (control.what.startsWith('button') || control.what.startsWith('summary') || ['checkbox', 'radio'].includes(control.type)) {
        expect(control.width, control.what).toBeGreaterThanOrEqual(24);
        expect(control.height, control.what).toBeGreaterThanOrEqual(24);
      }
    }
    // Nothing is wider than the popup.
    const overflow = await help.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    // Keyboard focus is clearly drawn.
    await help.getByLabel('What went wrong? (required)').focus();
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
    await expect(help.getByLabel('What went wrong? (required)')).toBeFocused();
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

    await help.getByRole('button', { name: 'Record this tab' }).click();
    await expect(help.locator('#record-status')).toHaveText(
      /^To record this page, close this, press the .+ button in the toolbar again, and try once more\.$/,
    );
    await help.getByRole('button', { name: 'Take a picture' }).click();
    await expect(help.locator('#pictures-status')).toHaveText(
      /^To take a picture of this page, close this, press the .+ button in the toolbar again, and try once more\.$/,
    );

    expect(await filters(fields.blurred)).toEqual(every(fields.blurred, 'none'));
    expect(await recordingFlag(background)).toEqual({});
    expect(await offscreenDocuments(background)).toBe(0);
    // Nothing was written, so nothing is kept.
    expect(await kept(background)).toEqual({});
    expect(outside(requests, extensionId, server.port)).toEqual([]);
  });
});
