import { browser } from 'wxt/browser';
import { isBackgroundRequest } from '@/lib/messages';

/**
 * Background service worker.
 *
 * Keeps the toolbar badge in step with each tab's open findings and does the
 * few things a content script cannot (open the options page, leave a page).
 * It holds no state of its own, so it is safe for the browser to stop it.
 */
export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message, sender, sendResponse): true | undefined => {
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
    if (command !== 'toggle-panel' || tab?.id === undefined) return;
    // No content script on this page (browser pages, the web store): nothing to toggle.
    browser.tabs.sendMessage(tab.id, { type: 'toggle-panel' }).catch(() => undefined);
  });
});

async function setBadge(tabId: number, count: number): Promise<void> {
  try {
    await browser.action.setBadgeText({ tabId, text: count > 0 ? String(Math.min(count, 99)) : '' });
    if (count > 0) {
      await browser.action.setBadgeBackgroundColor({ tabId, color: '#101828' });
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
