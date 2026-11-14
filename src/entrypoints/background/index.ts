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
  browser.runtime.onMessage.addListener((message, sender): undefined => {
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

/** Goes back if there is somewhere to go back to; otherwise shows a blank page. */
async function leavePage(tabId: number): Promise<void> {
  try {
    await browser.tabs.goBack(tabId);
  } catch {
    await browser.tabs.update(tabId, { url: 'about:blank' }).catch(() => undefined);
  }
}
