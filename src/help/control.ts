import { browser } from 'wxt/browser';
import { clearRecordingFlag, loadRecordingFlag, saveRecordingFlag, type RecordingFlag } from '@/lib/ext-storage';
import {
  isPageState,
  type BarRequest,
  type FieldsRequest,
  type HelpEvent,
  type HelpFailure,
  type HelpRequest,
  type HelpResult,
  type OffscreenEvent,
  type OffscreenRequest,
  type OffscreenStatus,
  type PictureResult,
  type RecordStatus,
  type StopReason,
  STOP_RECORDING_COMMAND,
} from '@/lib/messages';
import { loadRecordingRules } from '@/rules/help';

/**
 * "Show us where it hurts", the background worker's part.
 *
 * The requester fills in the help page (an extension page in its own tab). To
 * record or picture the page they came from, the help page asks here. This
 * module gets the browser's permission for that one tab, has its text fields
 * blurred, and asks the offscreen document to capture it. It also pauses the
 * recording while a new page loads (until that page's fields are blurred),
 * shows the "Recording" bar on the page, and stops when asked, at a limit, or
 * when either tab closes.
 *
 * Recording is Chrome only (tab capture and offscreen documents). The worker
 * may be stopped by the browser at any time, so what it must remember lives
 * in a storage value (`RecordingFlag`) while a recording runs.
 */

const OFFSCREEN_PATH = '/offscreen.html';
/** Time for a page to draw its blurred fields before the first picture is taken. */
const BLUR_SETTLE_MS = 250;
const BADGE_RECORDING = 'REC';
const BADGE_RECORDING_COLOR = '#b42318';

/** `undefined` until read from storage; then the recording in progress, or null. */
let flag: RecordingFlag | null | undefined;
/** The tab a picture is being taken of, if any. Its fields stay blurred meanwhile. */
let pictureTabId: number | null = null;
let resumeTimer: ReturnType<typeof setTimeout> | undefined;
let stopping: Promise<void> | null = null;

export function captureSupported(): boolean {
  return typeof browser.tabCapture?.getMediaStreamId === 'function' && typeof browser.offscreen?.createDocument === 'function';
}

async function currentFlag(): Promise<RecordingFlag | null> {
  if (flag === undefined) {
    const stored = await loadRecordingFlag().catch(() => null);
    // A flag without its offscreen document is left over from a crash or a restart.
    flag = stored && (await hasOffscreen()) ? stored : null;
    if (stored && !flag) await clearRecordingFlag().catch(() => undefined);
  }
  return flag;
}

/** The tab being recorded, if any. */
export async function recordingTabId(): Promise<number | null> {
  return (await currentFlag())?.tabId ?? null;
}

/** Requests only the extension's own pages may make: never a content script in a web page. */
const FROM_OUR_PAGES_ONLY: ReadonlySet<HelpRequest['type']> = new Set([
  'help-open',
  'help-record-start',
  'help-recording-taken',
  'help-recording-drop',
  'help-picture',
]);

/** Handles a request from the help page, the popup, the recording bar or the field blur script. */
export async function handleHelpRequest(
  message: HelpRequest,
  sender: { tab?: { id?: number }; frameId?: number; url?: string },
): Promise<unknown> {
  const senderTab = sender.tab?.id;
  if (FROM_OUR_PAGES_ONLY.has(message.type) && !sender.url?.startsWith(browser.runtime.getURL('/'))) return fail('failed');
  switch (message.type) {
    case 'help-open':
      await openHelpPage(message.tabId);
      return true;
    case 'help-record-start':
      if (senderTab === undefined) return fail('failed');
      return startRecording(message.tabId, senderTab);
    case 'help-record-stop':
      await stopRecording('asked');
      return true;
    case 'help-record-status':
      return recordStatus(senderTab);
    case 'help-recording-taken':
      await closeOffscreenIfIdle();
      return true;
    case 'help-recording-drop':
      if (senderTab !== undefined) await dropRecordingOf(senderTab);
      return true;
    case 'help-picture':
      return takePicture(message.tabId);
    case 'fields-state': {
      const current = await currentFlag();
      return { blur: senderTab !== undefined && (current?.tabId === senderTab || pictureTabId === senderTab) };
    }
    case 'fields-ready':
      if (sender.frameId === 0 && senderTab !== undefined && (await currentFlag())?.tabId === senderTab) {
        await resume(senderTab);
      }
      return true;
    case 'fields-leaving':
      if (sender.frameId === 0 && senderTab !== undefined && (await currentFlag())?.tabId === senderTab) {
        await pauseWhileLoading();
      }
      return true;
  }
}

export async function handleOffscreenEvent(message: OffscreenEvent): Promise<void> {
  if (message.type === 'offscreen-stopped') await stopRecording(message.reason);
  // 'offscreen-alive' needs nothing: receiving it keeps this worker awake.
}

/** A tab closed: stop recording it, or drop a recording its help page was waiting for. */
export async function onTabRemoved(tabId: number): Promise<void> {
  const current = await currentFlag();
  if (current?.tabId === tabId) await stopRecording('tab-closed');
  else await dropRecordingOf(tabId);
}

/** The browser started or the extension was updated: no recording can still be running. */
export async function resetRecordingState(): Promise<void> {
  flag = null;
  await clearRecordingFlag().catch(() => undefined);
}

/** The keyboard shortcut, the popup and the bar's button all end here. */
export async function stopRecording(reason: StopReason): Promise<void> {
  if (stopping) return stopping;
  const current = await currentFlag();
  if (!current) return;
  stopping = (async () => {
    clearTimeout(resumeTimer);
    const status = await sendOffscreen<OffscreenStatus>({ target: 'offscreen', type: 'offscreen-stop' });
    flag = null;
    await clearRecordingFlag().catch(() => undefined);
    await blurTab(current.tabId, false);
    await sendBar(current.tabId, null);
    await restoreBadge(current.tabId);
    const event: HelpEvent = {
      type: 'help-recording-stopped',
      tabId: current.tabId,
      reason: status?.ok ? reason : 'error',
      durationMs: status?.elapsedMs ?? 0,
    };
    await browser.runtime.sendMessage(event).catch(() => undefined);
    await focusTab(current.helpTabId);
  })();
  try {
    await stopping;
  } finally {
    stopping = null;
  }
}

/** The badge for a tab that reports its findings: the count, or REC while it is recorded. */
export async function badgeText(tabId: number, count: number): Promise<{ text: string; color: string }> {
  if ((await currentFlag())?.tabId === tabId) return { text: BADGE_RECORDING, color: BADGE_RECORDING_COLOR };
  return { text: count > 0 ? String(Math.min(count, 99)) : '', color: '#101828' };
}

// ── Opening the help page ────────────────────────────────────────────────

async function openHelpPage(tabId: number): Promise<void> {
  const target = await browser.tabs.get(tabId).catch(() => null);
  if (!target) return;
  // One help page per tab: bring back the one that is open.
  const url = browser.runtime.getURL(`/help.html?tab=${tabId}`);
  const open = await browser.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [url] }).catch(() => []);
  const existing = open.find((context) => context.tabId !== undefined && context.tabId >= 0);
  if (existing?.tabId !== undefined) {
    await focusTab(existing.tabId);
    return;
  }
  await browser.tabs.create({
    url,
    windowId: target.windowId,
    index: target.index + 1,
    openerTabId: tabId,
    active: true,
  });
}

// ── Recording ────────────────────────────────────────────────────────────

function fail(reason: HelpFailure): { ok: false; reason: HelpFailure } {
  return { ok: false, reason };
}

async function startRecording(tabId: number, helpTabId: number): Promise<HelpResult> {
  if (!captureSupported()) return fail('unsupported');
  if ((await currentFlag()) || pictureTabId !== null || stopping) return fail('busy');
  if (!(await browser.tabs.get(tabId).catch(() => null))) return fail('tab-gone');

  // Works only for a tab where the requester pressed the toolbar button (activeTab),
  // until that tab goes to another site.
  const streamId = await mediaStreamId(tabId);
  if (!streamId) return fail('no-permission');

  // Blur first: the recording must never see a field before it is blurred.
  flag = { tabId, helpTabId, startedAt: Date.now() };
  await saveRecordingFlag(flag);
  await blurTab(tabId, true);

  await ensureOffscreen();
  const started = await sendOffscreen<OffscreenStatus>({ target: 'offscreen', type: 'offscreen-record', streamId, owner: helpTabId });
  if (!started?.ok) {
    flag = null;
    await clearRecordingFlag().catch(() => undefined);
    await blurTab(tabId, false);
    await closeOffscreenIfIdle();
    return fail('failed');
  }
  await setBadge(tabId, BADGE_RECORDING, BADGE_RECORDING_COLOR);
  await focusTab(tabId);
  await sendBar(tabId, await recordStatus(tabId));
  return { ok: true };
}

async function recordStatus(askingTab: number | undefined): Promise<RecordStatus> {
  const maxSeconds = loadRecordingRules().maxSeconds;
  const current = await currentFlag();
  if (!current) return { recording: false, tabId: null, thisTab: false, elapsedMs: 0, paused: false, maxSeconds, shortcut: '' };
  const status = await sendOffscreen<OffscreenStatus>({ target: 'offscreen', type: 'offscreen-status' });
  return {
    recording: true,
    tabId: current.tabId,
    thisTab: askingTab === current.tabId,
    elapsedMs: status?.elapsedMs ?? Date.now() - current.startedAt,
    paused: status?.paused ?? false,
    maxSeconds,
    shortcut: await stopShortcut(),
  };
}

/** The shortcut the requester has for 'stop-recording', if any. */
export async function stopShortcut(): Promise<string> {
  const commands = await browser.commands.getAll().catch(() => []);
  return commands.find((command) => command.name === STOP_RECORDING_COMMAND)?.shortcut ?? '';
}

/** A new page is loading in the recorded tab: pause until its fields are blurred. */
async function pauseWhileLoading(): Promise<void> {
  await sendOffscreen({ target: 'offscreen', type: 'offscreen-pause' });
  clearTimeout(resumeTimer);
  // Some pages never run the blur script (an error page, a PDF): go on after a while.
  resumeTimer = setTimeout(() => {
    void sendOffscreen({ target: 'offscreen', type: 'offscreen-resume' });
  }, loadRecordingRules().resumeAfterSeconds * 1000);
}

async function resume(tabId: number): Promise<void> {
  clearTimeout(resumeTimer);
  await sendOffscreen({ target: 'offscreen', type: 'offscreen-resume' });
  // A new page resets the toolbar badge.
  await setBadge(tabId, BADGE_RECORDING, BADGE_RECORDING_COLOR);
  // The new page's bar may have shown "Paused" before this; it says "Recording" again.
  // (If the page has no bar yet, it asks when it is ready.)
  await sendBar(tabId, await recordStatus(tabId));
}

/** The help page in `helpTabId` no longer wants its recording (deleted, or the tab closed). */
async function dropRecordingOf(helpTabId: number): Promise<void> {
  const current = await currentFlag();
  if (current?.helpTabId === helpTabId) {
    // Its help page went away while recording: nobody can check or send this recording.
    await stopRecording('asked');
  }
  if (!(await hasOffscreen())) return;
  await sendOffscreen({ target: 'offscreen', type: 'offscreen-discard', owner: helpTabId });
  await closeOffscreenIfIdle();
}

// ── Pictures ─────────────────────────────────────────────────────────────

async function takePicture(tabId: number): Promise<PictureResult> {
  if (!captureSupported()) return fail('unsupported');
  if ((await currentFlag()) || pictureTabId !== null || stopping) return fail('busy');
  if (!(await browser.tabs.get(tabId).catch(() => null))) return fail('tab-gone');
  const streamId = await mediaStreamId(tabId);
  if (!streamId) return fail('no-permission');

  pictureTabId = tabId;
  try {
    await blurTab(tabId, true);
    await ensureOffscreen();
    const answer = await sendOffscreen<PictureResult>({ target: 'offscreen', type: 'offscreen-still', streamId });
    return answer ?? fail('failed');
  } finally {
    pictureTabId = null;
    await blurTab(tabId, false);
    await closeOffscreenIfIdle();
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────

async function mediaStreamId(tabId: number): Promise<string | null> {
  try {
    return await browser.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch {
    return null;
  }
}

async function blurTab(tabId: number, on: boolean): Promise<void> {
  const message: FieldsRequest = { type: 'fields-blur', on };
  // Every frame of the tab gets it. A page with no script (a browser page) cannot be captured anyway.
  await browser.tabs.sendMessage(tabId, message).catch(() => undefined);
  if (on) await new Promise((resolve) => setTimeout(resolve, BLUR_SETTLE_MS));
}

async function sendBar(tabId: number, status: RecordStatus | null): Promise<void> {
  const message: BarRequest = { type: 'recording-bar', status };
  await browser.tabs.sendMessage(tabId, message, { frameId: 0 }).catch(() => undefined);
}

async function setBadge(tabId: number, text: string, color: string): Promise<void> {
  try {
    await browser.action.setBadgeText({ tabId, text });
    await browser.action.setBadgeBackgroundColor({ tabId, color });
    await browser.action.setBadgeTextColor({ tabId, color: '#ffffff' });
  } catch {
    // The tab closed.
  }
}

/** Puts the tab's findings count back on the badge. */
async function restoreBadge(tabId: number): Promise<void> {
  const state: unknown = await browser.tabs.sendMessage(tabId, { type: 'get-state' }, { frameId: 0 }).catch(() => null);
  const open = isPageState(state) && !state.paused ? state.findings.filter((f) => f.status === 'open').length : 0;
  const badge = await badgeText(tabId, open);
  await setBadge(tabId, badge.text, badge.color);
}

async function focusTab(tabId: number): Promise<void> {
  try {
    const tab = await browser.tabs.update(tabId, { active: true });
    if (tab?.windowId !== undefined) await browser.windows.update(tab.windowId, { focused: true });
  } catch {
    // The tab closed.
  }
}

async function hasOffscreen(): Promise<boolean> {
  if (!captureSupported()) return false;
  const contexts = await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).catch(() => []);
  return contexts.length > 0;
}

let creating: Promise<void> | null = null;
let closing: Promise<void> | null = null;

async function ensureOffscreen(): Promise<void> {
  // A document on its way out takes no more messages: wait until it is gone, then make another.
  if (closing) await closing;
  // A document still loading is listed already, but cannot answer yet.
  if (creating) return creating;
  if (await hasOffscreen()) return;
  creating ??= browser.offscreen
    .createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['USER_MEDIA'],
      justification: 'Records or takes a picture of the tab the user chose, for their help request.',
    })
    .catch(async (error: unknown) => {
      // Two requests at once: the other one made it.
      if (!(await hasOffscreen())) throw error;
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

/** True while a recording or a picture needs the offscreen document, or it is being made or closed. */
function offscreenInUse(): boolean {
  return Boolean(flag) || pictureTabId !== null || creating !== null || closing !== null;
}

/** Closes the offscreen document when nothing needs it: no recording, none waiting for its help page, no picture. */
async function closeOffscreenIfIdle(): Promise<void> {
  if (offscreenInUse() || !(await hasOffscreen()) || (await currentFlag())) return;
  const status = await sendOffscreen<OffscreenStatus>({ target: 'offscreen', type: 'offscreen-status' });
  if (status && (status.recording || status.holding)) return;
  // A recording or a picture may have started while the document answered.
  if (offscreenInUse()) return;
  closing = browser.offscreen
    .closeDocument()
    .catch(() => undefined)
    .finally(() => {
      closing = null;
    });
  await closing;
}

async function sendOffscreen<T = unknown>(message: OffscreenRequest): Promise<T | null> {
  try {
    return ((await browser.runtime.sendMessage(message)) as T | undefined) ?? null;
  } catch {
    return null;
  }
}
