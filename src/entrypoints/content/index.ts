import { browser } from 'wxt/browser';
import { Controller } from '@/content/controller';
import { loadSettings, loadTimerStore, onSettingsChanged, saveReport, updateSettings } from '@/lib/ext-storage';
import { isContentRequest, type BackgroundRequest } from '@/lib/messages';
import { withHost } from '@/lib/settings';
import { downloadJson } from '@/report/download';
import { startRecorder } from '@/report/recorder';
import { lightCopy, reportFileName } from '@/report/report';
import { loadRules } from '@/rules';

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
      sendResponse(controller.getState());
    };

    const stopWatchingSettings = onSettingsChanged((next) => controller.setSettings(next));
    browser.runtime.onMessage.addListener(onMessage);
    controller.start();

    // The extension was updated or switched off: hand the page back.
    ctx.onInvalidated(() => {
      stopWatchingSettings();
      browser.runtime.onMessage.removeListener(onMessage);
      controller.stop();
    });
  },
});
