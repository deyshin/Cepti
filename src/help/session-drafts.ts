import { browser } from 'wxt/browser';
import { draftKeys, parseDraft, withoutPictures, type DraftStore } from './draft';

/**
 * Unsent help requests in `chrome.storage.session` (see `draft.ts`): memory
 * only, never written to disk, out of reach of content scripts, and cleared
 * when the browser closes or the extension is updated.
 *
 * The only module that touches session storage. The convention linter holds
 * everything else to `chrome.storage.local`.
 */
export function sessionDrafts(): DraftStore {
  const area = browser.storage.session;
  return {
    async load(tabId) {
      const keys = draftKeys(tabId);
      const stored: Record<string, unknown> = await area.get([keys.draft, keys.pictures]).catch(() => ({}));
      return parseDraft(stored[keys.draft], stored[keys.pictures] ?? []);
    },
    async save(tabId, draft, withPictures) {
      const keys = draftKeys(tabId);
      try {
        await area.set(
          withPictures ? { [keys.draft]: withoutPictures(draft), [keys.pictures]: draft.pictures } : { [keys.draft]: withoutPictures(draft) },
        );
        return true;
      } catch {
        // Over the browser's limit for this memory (10 MB for the whole extension).
        return false;
      }
    },
    async remove(tabId) {
      const keys = draftKeys(tabId);
      await area.remove([keys.draft, keys.pictures]).catch(() => undefined);
    },
  };
}

/** A tab closed: its unsent request goes with it. */
export async function removeDraftOf(tabId: number): Promise<void> {
  await sessionDrafts().remove(tabId);
}
