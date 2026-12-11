import { browser } from 'wxt/browser';
import { PRODUCT_NAME } from '@/brand';
import { requestUpload, sendHelpRequest, uploadRecording } from '@/help/client';
import { describeBrowser } from '@/help/device';
import { HelpPage, type CollectedRecording } from '@/help/page';
import {
  MEDIA_CHANNEL,
  STOP_RECORDING_COMMAND,
  isHelpEvent,
  isPageState,
  type HelpRequest,
  type HelpResult,
  type MediaMessage,
  type PictureResult,
} from '@/lib/messages';
import { NS } from '@/lib/ns';
import { HELP_STRINGS as S } from '@/lib/strings';
import { loadHelpRules, loadRecordingRules } from '@/rules/help';
import { adoptPageStyles } from '@/ui/page-styles';

/**
 * Help page entry: wires `HelpPage` to the extension. Opened from the popup as
 * `help.html?tab=<id>`, next to the tab the requester came from.
 */

/** How long to wait for the recorder to hand over a recording. */
const COLLECT_MS = 15_000;

const rules = loadHelpRules();

function ask<T>(message: HelpRequest): Promise<T | null> {
  return (browser.runtime.sendMessage(message) as Promise<T>).catch(() => null);
}

/** The address of the page in `tabId`, from its content script; '' if it has none. */
async function addressOf(tabId: number): Promise<string> {
  const state: unknown = await browser.tabs.sendMessage(tabId, { type: 'get-state' }, { frameId: 0 }).catch(() => null);
  return isPageState(state) ? (state.address ?? '') : '';
}

function collectRecording(owner: number): Promise<CollectedRecording | null> {
  return new Promise((resolve) => {
    const channel = new BroadcastChannel(`${NS}-${MEDIA_CHANNEL}`);
    const finish = (value: CollectedRecording | null) => {
      clearTimeout(timer);
      channel.close();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), COLLECT_MS);
    channel.addEventListener('message', (event: MessageEvent<MediaMessage>) => {
      const message = event.data;
      if (message.type === 'want-recording' || message.owner !== owner) return;
      if (message.type === 'no-recording') {
        finish(null);
        return;
      }
      finish({
        frames: message.frames,
        track: { codecId: message.codecId, width: message.width, height: message.height },
        durationMs: message.durationMs,
      });
    });
    channel.postMessage({ type: 'want-recording', owner } satisfies MediaMessage);
  });
}

async function stopShortcut(): Promise<string> {
  const commands = await browser.commands.getAll().catch(() => []);
  return commands.find((command) => command.name === STOP_RECORDING_COMMAND)?.shortcut ?? '';
}

async function main(): Promise<void> {
  adoptPageStyles(document);
  document.title = S.documentTitle(rules.practice);
  const title = document.getElementById('title');
  if (title) title.textContent = S.title;
  const root = document.getElementById('help');
  if (!root) return;

  const param = Number(new URLSearchParams(location.search).get('tab') ?? NaN);
  const tabId = Number.isInteger(param) && param >= 0 ? param : null;
  const [address, self] = await Promise.all([tabId === null ? '' : addressOf(tabId), browser.tabs.getCurrent()]);
  const owner = self?.id ?? -1;
  const { intake } = rules;
  const canRecord =
    import.meta.env.CHROME && typeof browser.tabCapture?.getMediaStreamId === 'function' && typeof browser.offscreen?.createDocument === 'function';
  const failed = { ok: false, reason: 'failed' } as const;

  const page = new HelpPage({
    doc: document,
    root,
    product: PRODUCT_NAME,
    rules,
    recordingRules: loadRecordingRules(),
    source: { tabId, address },
    setup: describeBrowser(navigator as Navigator & { userAgentData?: { brands?: { brand: string; version: string }[]; platform?: string } }),
    canRecord,
    api: {
      startRecording: async () =>
        tabId === null ? failed : ((await ask<HelpResult>({ type: 'help-record-start', tabId })) ?? failed),
      stopRecording: async () => {
        await ask({ type: 'help-record-stop' });
      },
      collectRecording: () => collectRecording(owner),
      recordingTaken: () => void ask({ type: 'help-recording-taken' }),
      dropRecording: () => void ask({ type: 'help-recording-drop' }),
      takePicture: async () =>
        tabId === null ? failed : ((await ask<PictureResult>({ type: 'help-picture', tabId })) ?? failed),
      requestUpload: (recording) =>
        requestUpload(intake.uploadEndpoint, recording, intake.uploadHosts, intake.timeoutSeconds * 1000),
      upload: (ticket, blob, onProgress) =>
        uploadRecording(ticket, blob, intake.uploadHosts, onProgress, intake.uploadTimeoutSeconds * 1000),
      send: (data) => sendHelpRequest(intake.endpoint, data, intake.timeoutSeconds * 1000),
      copyText: (text) =>
        navigator.clipboard.writeText(text).then(
          () => true,
          () => false,
        ),
      stopShortcut,
    },
  });

  browser.runtime.onMessage.addListener((message): undefined => {
    if (!isHelpEvent(message)) return;
    if (message.type === 'help-recording-stopped' && message.tabId === tabId) void page.recordingStopped(message.reason);
    if (message.type === 'help-recording-lost') page.recordingLost();
  });

  // Nothing is kept anywhere else: leaving the page loses the request.
  window.addEventListener('beforeunload', (event) => {
    if (!page.dirty) return;
    event.preventDefault();
    event.returnValue = S.leaveWarning;
  });
  window.addEventListener('pagehide', () => {
    void ask({ type: 'help-recording-drop' });
  });
}

void main();
