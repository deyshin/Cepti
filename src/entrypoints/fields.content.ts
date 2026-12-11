import { browser } from 'wxt/browser';
import { FieldBlur, blurCss, type ShadowRootOf } from '@/capture/blur';
import { loadRecordingFlag, onRecordingFlagChanged } from '@/lib/ext-storage';
import { isFieldsRequest, type HelpRequest } from '@/lib/messages';
import { loadRecordingRules } from '@/rules/help';

/**
 * Field blur script: blurs text fields while a tab is recorded or pictured for
 * a help request, in every frame of the page, from the moment a page starts.
 *
 * On every page it only reads one storage value. Nothing else happens unless a
 * recording is in progress. It never reads what is typed: the blur is a style.
 */
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_start',
  allFrames: true,
  matchAboutBlank: true,
  // Chromium builds only: see src/help/env.d.ts.
  exclude: ['firefox', 'safari'],

  main() {
    const top = window === window.top;
    // Closed shadow roots too: an extension may look inside them, the page's own scripts may not.
    const shadowRootOf: ShadowRootOf = (element) => {
      try {
        return browser.dom?.openOrClosedShadowRoot?.(element as HTMLElement) ?? element.shadowRoot;
      } catch {
        return element.shadowRoot;
      }
    };
    let blur: FieldBlur | null = null;
    const set = (on: boolean) => {
      if (on) {
        blur ??= new FieldBlur(document, blurCss(loadRecordingRules().blur), shadowRootOf);
        blur.on();
      } else {
        blur?.off();
      }
    };
    const tell = (message: HelpRequest) => browser.runtime.sendMessage(message).catch(() => null);

    // The background worker turns the blur on and off for the tab it records or pictures.
    browser.runtime.onMessage.addListener((message, _sender, sendResponse): undefined => {
      if (!isFieldsRequest(message)) return;
      set(message.on);
      sendResponse(true);
    });

    // A page that starts while some tab is recorded blurs at once, then asks
    // whether its own tab is the one. Waiting for the answer first could let
    // a field show for a moment.
    const check = async () => {
      const flag = await loadRecordingFlag().catch(() => null);
      if (!flag) {
        set(false);
        return;
      }
      set(true);
      const answer: unknown = await tell({ type: 'fields-state' });
      const on = typeof answer === 'object' && answer !== null && (answer as { blur?: unknown }).blur === true;
      set(on);
      if (on && top) void tell({ type: 'fields-ready' });
    };
    void check();

    // A page restored from the back-forward cache does not start again.
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) void check();
    });
    if (top) {
      // The recording pauses until the next page has its fields blurred.
      window.addEventListener('pagehide', () => {
        if (blur?.active) void tell({ type: 'fields-leaving' });
      });
    }
    onRecordingFlagChanged((flag) => {
      if (!flag) set(false);
    });
  },
});
