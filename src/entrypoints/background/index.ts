import { browser } from 'wxt/browser';
import { HELP_AVAILABLE } from '@/help/available';
import {
  badgeText,
  handleHelpRequest,
  handleOffscreenEvent,
  onTabRemoved,
  resetRecordingState,
  stopRecording,
} from '@/help/control';
import { STOP_RECORDING_COMMAND, isBackgroundRequest, isHelpRequest, isOffscreenEvent } from '@/lib/messages';

/**
 * Background service worker.
 *
 * Keeps the toolbar badge in step with each tab's open findings and does the
 * few things a content script cannot (open the options page, leave a page).
 * For "Show us where it hurts" it gets the browser's permission to record or
 * picture a tab and runs the recording (see `src/help/control.ts`); what it
 * must remember while recording is kept in storage, so it is still safe for
 * the browser to stop this worker.
 */
export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message, sender, sendResponse): true | undefined => {
    if (HELP_AVAILABLE && isHelpRequest(message)) {
      void handleHelpRequest(message, sender).then(sendResponse, () => sendResponse(null));
      return true;
    }
    if (HELP_AVAILABLE && isOffscreenEvent(message)) {
      void handleOffscreenEvent(message);
      return;
    }
    if (!isBackgroundRequest(message)) return;
    const tabId = sender.tab?.id;

    switch (message.type) {
      case 'findings-count':
        if (tabId === undefined) return;
        void setBadge(tabId, message.count);
        return;
      case 'open-options':
        void browser.runtime.openOptionsPage();
        return;
      case 'leave-page':
        if (tabId === undefined) return;
        void leavePage(tabId);
        return;
      case 'capture-tab':
        // Only works after the user pressed the toolbar button on this tab (activeTab).
        void capture(sender.tab?.windowId, message.quality).then(sendResponse);
        return true;
    }
  });

  browser.commands.onCommand.addListener((command, tab) => {
    if (HELP_AVAILABLE && command === STOP_RECORDING_COMMAND) {
      void stopRecording('asked');
      return;
    }
    if (command !== 'toggle-panel' || tab?.id === undefined) return;
    // No content script on this page (browser pages, the web store): nothing to toggle.
    browser.tabs.sendMessage(tab.id, { type: 'toggle-panel' }).catch(() => undefined);
  });

  if (HELP_AVAILABLE) {
    browser.tabs.onRemoved.addListener((tabId) => {
      void onTabRemoved(tabId);
    });
    // A recording never outlives the browser or an update of the extension.
    browser.runtime.onStartup.addListener(() => void resetRecordingState());
    browser.runtime.onInstalled.addListener(() => void resetRecordingState());
  }
});

async function setBadge(tabId: number, count: number): Promise<void> {
  try {
    const badge = HELP_AVAILABLE
      ? await badgeText(tabId, count)
      : { text: count > 0 ? String(Math.min(count, 99)) : '', color: '#101828' };
    await browser.action.setBadgeText({ tabId, text: badge.text });
    if (badge.text) {
      await browser.action.setBadgeBackgroundColor({ tabId, color: badge.color });
      await browser.action.setBadgeTextColor({ tabId, color: '#ffffff' });
    }
  } catch {
    // The tab closed before we got here.
  }
}

/** A JPEG of what the tab shows right now, as a data URL. Null if the browser says no. */
async function capture(windowId: number | undefined, quality: number): Promise<string | null> {
  try {
    const options = { format: 'jpeg' as const, quality };
    return windowId === undefined
      ? await browser.tabs.captureVisibleTab(options)
      : await browser.tabs.captureVisibleTab(windowId, options);
  } catch {
    return null;
  }
}

/** Goes back if there is somewhere to go back to; otherwise shows a blank page. */
async function leavePage(tabId: number): Promise<void> {
  try {
    await browser.tabs.goBack(tabId);
  } catch {
    await browser.tabs.update(tabId, { url: 'about:blank' }).catch(() => undefined);
  }
}
