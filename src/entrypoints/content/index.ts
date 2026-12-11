import { browser } from 'wxt/browser';
import { PRODUCT_NAME } from '@/brand';
import { Controller } from '@/content/controller';
import {
  loadRecordingFlag,
  loadSettings,
  loadTimerStore,
  onRecordingFlagChanged,
  onSettingsChanged,
  saveReport,
  updateSettings,
} from '@/lib/ext-storage';
import { isBarRequest, isContentRequest, isRecordStatus, type BackgroundRequest, type HelpRequest } from '@/lib/messages';
import { withHost } from '@/lib/settings';
import { RecordingBar } from '@/overlay/recording-bar';
import { downloadJson } from '@/report/download';
import { addressOf } from '@/report/redact';
import { startRecorder } from '@/report/recorder';
import { lightCopy, reportFileName } from '@/report/report';
import { loadRules } from '@/rules';
import { loadRecordingRules } from '@/rules/help';

/**
 * Content script: the glue between the page controller and the extension.
 * Runs in the top frame of http(s) pages, after the page has loaded.
 *
 * Everything happens on this device. This file sends messages only to the
 * extension's own background worker and popup.
 */
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_idle',
  allFrames: false,

  async main(ctx) {
    const rules = loadRules();
    const [settings, store] = await Promise.all([loadSettings(), loadTimerStore(rules.countdown)]);
    if (ctx.isInvalid) return;

    const tell = (message: BackgroundRequest) => {
      // The worker may be asleep or the extension reloading. Neither is an error here.
      browser.runtime.sendMessage(message).catch(() => undefined);
    };

    const controller = new Controller({
      doc: document,
      rules,
      settings,
      store,
      appVersion: browser.runtime.getManifest().version,
      recorder: startRecorder,
      hooks: {
        onCount: (count) => tell({ type: 'findings-count', count }),
        onOpenSettings: () => tell({ type: 'open-options' }),
        onLeavePage: () => tell({ type: 'leave-page' }),
        onTrustSite: (hostname) => {
          void updateSettings((current) => withHost(current, 'trustedLookalikes', hostname, true));
        },
        onSaveReport: (report) => {
          // Kept in this browser and handed to the user as a file. Never uploaded.
          // The picture and the recording go into the file only: they are too big to keep.
          void saveReport(lightCopy(report), rules.report.maxStored).catch(() => undefined);
          downloadJson(document, reportFileName(report), report);
        },
        onCapture: () =>
          browser.runtime
            .sendMessage({ type: 'capture-tab', quality: rules.report.screenshotQuality } satisfies BackgroundRequest)
            .then((answer: unknown) => (typeof answer === 'string' && answer.startsWith('data:image/') ? answer : null))
            .catch(() => null),
        onDetectorError: (id, error) => console.warn(`[detector ${id}]`, error),
      },
    });

    const onMessage = (
      message: unknown,
      _sender: unknown,
      sendResponse: (response?: unknown) => void,
    ): undefined => {
      if (!isContentRequest(message)) return;
      switch (message.type) {
        case 'get-state':
          break;
        case 'fix':
          controller.fix(message.id);
          break;
        case 'undo':
          controller.undo(message.id);
          break;
        case 'dismiss':
          controller.dismiss(message.id);
          break;
        case 'fix-all':
          controller.fixAll();
          break;
        case 'restore-dismissed':
          controller.restoreDismissed();
          break;
        case 'show':
          controller.show(message.id);
          break;
        case 'toggle-panel':
          controller.togglePanel();
          break;
        case 'start-report':
          controller.startReport();
          break;
      }
      // Every request answers with the page's state after the action.
      // The address (no query string, no fragment) starts a help request's "where".
      sendResponse({ ...controller.getState(), address: addressOf(document) });
    };

    // "Show us where it hurts" (Chromium builds): the bar shown while this tab is recorded.
    const stopRecordingBar = import.meta.env.HELP ? showRecordingBar(ctx) : () => undefined;

    const stopWatchingSettings = onSettingsChanged((next) => controller.setSettings(next));
    browser.runtime.onMessage.addListener(onMessage);
    controller.start();

    // The extension was updated or switched off: hand the page back.
    ctx.onInvalidated(() => {
      stopWatchingSettings();
      stopRecordingBar();
      browser.runtime.onMessage.removeListener(onMessage);
      controller.stop();
    });
  },
});

/**
 * The bar shown on the page while its tab is recorded for a help request, and
 * the note after it when the popup cannot open by itself: the background
 * worker shows and hides them, and a page that opens mid-recording asks for
 * the bar. Returns a function that takes it away.
 */
function showRecordingBar(ctx: { readonly isInvalid: boolean }): () => void {
  const bar = new RecordingBar(document, {
    onStop: () => {
      browser.runtime.sendMessage({ type: 'help-record-stop' } satisfies HelpRequest).catch(() => undefined);
    },
    warnSecondsLeft: loadRecordingRules().warnSecondsLeft,
    product: PRODUCT_NAME,
  });
  const onBar = (message: unknown, _sender: unknown, sendResponse: (response?: unknown) => void): undefined => {
    if (!isBarRequest(message)) return;
    if (message.status?.recording) bar.show(message.status);
    else if (message.saved) bar.saved();
    else bar.hide();
    sendResponse(true);
  };
  browser.runtime.onMessage.addListener(onBar);
  // A page that opens while its tab is recorded shows the bar again.
  void loadRecordingFlag()
    .then(async (flag) => {
      if (!flag || ctx.isInvalid) return;
      const status: unknown = await browser.runtime.sendMessage({ type: 'help-record-status' } satisfies HelpRequest);
      if (isRecordStatus(status) && status.recording && status.thisTab && !ctx.isInvalid) bar.show(status);
    })
    .catch(() => undefined);
  const stopWatching = onRecordingFlagChanged((flag) => {
    if (!flag) bar.endRecording();
  });
  return () => {
    stopWatching();
    browser.runtime.onMessage.removeListener(onBar);
    bar.hide();
  };
}
