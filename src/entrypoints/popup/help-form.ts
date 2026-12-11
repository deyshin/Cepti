import { browser } from 'wxt/browser';
import { PRODUCT_NAME } from '@/brand';
import { requestUpload, sendHelpRequest, uploadRecording } from '@/help/client';
import { describeBrowser } from '@/help/device';
import type { DraftStore, HelpDraft } from '@/help/draft';
import { HelpPanel, type CollectedRecording } from '@/help/panel';
import {
  MEDIA_CHANNEL,
  STOP_RECORDING_COMMAND,
  isHelpEvent,
  isRecordStatus,
  type HelpRequest,
  type HelpResult,
  type MediaMessage,
  type PictureResult,
  type RecordStatus,
} from '@/lib/messages';
import { NS } from '@/lib/ns';
import { loadHelpRules, loadRecordingRules } from '@/rules/help';

/**
 * "Show us where it hurts" in the toolbar popup: wires `HelpPanel` to the
 * extension. The popup loads this module only when the requester opens the
 * help form, and only Chromium builds have it (see `src/help/env.d.ts`). It is
 * the one part of the popup that can reach the network, through
 * `src/help/client.ts`, when the requester presses Send request.
 */

/** How long to wait for the recorder to hand over a recording. */
const COLLECT_MS = 15_000;

export interface HelpViewOptions {
  readonly root: HTMLElement;
  /** The tab the popup is for. */
  readonly tabId: number | null;
  /** That tab's address, without query or fragment. */
  readonly address: string;
  readonly draft: HelpDraft | null;
  readonly drafts: DraftStore;
  /** Back to the findings. */
  readonly back: () => void;
  /** False when tests open the popup in a tab of its own: it then stays open. */
  readonly canClose: boolean;
}

function ask<T>(message: HelpRequest): Promise<T | null> {
  return (browser.runtime.sendMessage(message) as Promise<T>).catch(() => null);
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
        stopped: message.stopped,
      });
    });
    channel.postMessage({ type: 'want-recording', owner } satisfies MediaMessage);
  });
}

async function stopShortcut(): Promise<string> {
  const commands = await browser.commands.getAll().catch(() => []);
  return commands.find((command) => command.name === STOP_RECORDING_COMMAND)?.shortcut ?? '';
}

/** Builds the help form for the popup's tab. `start()` it once it shows. */
export function createHelpView(options: HelpViewOptions): HelpPanel {
  const rules = loadHelpRules();
  const { intake } = rules;
  const { tabId, drafts } = options;
  const failed = { ok: false, reason: 'failed' } as const;
  const canRecord =
    import.meta.env.CHROME && typeof browser.tabCapture?.getMediaStreamId === 'function' && typeof browser.offscreen?.createDocument === 'function';

  const panel = new HelpPanel({
    doc: document,
    root: options.root,
    product: PRODUCT_NAME,
    rules,
    recordingRules: loadRecordingRules(),
    source: { tabId, address: options.address },
    setup: describeBrowser(navigator as Navigator & { userAgentData?: { brands?: { brand: string; version: string }[]; platform?: string } }),
    canRecord,
    draft: options.draft,
    api: {
      startRecording: async () =>
        tabId === null ? failed : ((await ask<HelpResult>({ type: 'help-record-start', tabId })) ?? failed),
      stopRecording: async () => {
        await ask({ type: 'help-record-stop' });
      },
      recordStatus: async () => {
        const status = await ask<RecordStatus>({ type: 'help-record-status' });
        return isRecordStatus(status) ? status : null;
      },
      collectRecording: async () => {
        if (tabId === null) return null;
        const recording = await collectRecording(tabId);
        if (recording) void ask({ type: 'help-recording-seen', tabId });
        return recording;
      },
      dropRecording: () => {
        if (tabId !== null) void ask({ type: 'help-recording-drop', tabId });
      },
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
      saveDraft: async (draft, withPictures) => {
        if (tabId === null) return false;
        if (draft) return drafts.save(tabId, draft, withPictures);
        await drafts.remove(tabId);
        return true;
      },
      close: () => {
        if (options.canClose) window.close();
      },
      back: options.back,
    },
  });

  browser.runtime.onMessage.addListener((message): undefined => {
    if (!isHelpEvent(message)) return;
    if (message.tabId === tabId) void panel.recordingStopped();
    else panel.otherTabRecording(false);
  });
  return panel;
}
