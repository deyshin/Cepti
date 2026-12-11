import { browser } from 'wxt/browser';
import { PRODUCT_NAME } from '@/brand';
import type { HelpDraft } from '@/help/draft';
import type { HelpPanel } from '@/help/panel';
import { sessionDrafts } from '@/help/session-drafts';
import { onSettingsChanged, updateSettings } from '@/lib/ext-storage';
import { isPageState, isRecordStatus, type ContentRequest, type HelpRequest, type PageState, type RecordStatus } from '@/lib/messages';
import { withHost } from '@/lib/settings';
import { STRINGS as S } from '@/lib/strings';
import { createFindingItem, findingsSignature } from '@/overlay/finding-item';
import { loadHelpRules } from '@/rules/help';
import { adoptPageStyles } from '@/ui/page-styles';

/**
 * Toolbar popup: the findings for the current tab, "Fix all", "Pause on this
 * site", and, in Chromium builds, "Show us where it hurts", whose form opens
 * in the popup itself (`help-form.ts`).
 *
 * The findings come from the tab's content script, and every action on them
 * is a message to it. Nothing leaves the browser, except a help request when
 * the requester presses Send request on its form.
 */

const REFRESH_MS = 1500;

/** Tests open the popup in a tab of its own and say which tab to show. It then never closes itself. */
const forcedTab = new URLSearchParams(location.search).get('tabId');
const inTab = forcedTab !== null;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`popup is missing #${id}`);
  return el as T;
}

const ui = {
  title: byId('title'),
  openSettings: byId<HTMLButtonElement>('open-settings'),
  findingsView: byId('findings-view'),
  pageHeading: byId('page-heading'),
  status: byId('status'),
  hint: byId('hint'),
  list: byId('list'),
  fixAll: byId<HTMLButtonElement>('fix-all'),
  showHidden: byId<HTMLButtonElement>('show-hidden'),
  helpEntry: byId('help-entry'),
  helpOpen: byId<HTMLButtonElement>('help-open'),
  helpHint: byId('help-hint'),
  recordingRow: byId('recording-row'),
  recordingStatus: byId('recording-status'),
  recordStop: byId<HTMLButtonElement>('record-stop'),
  helpView: byId('help-view'),
  foot: byId('foot'),
  pauseRow: byId('pause-row'),
  pause: byId<HTMLInputElement>('pause'),
  pauseLabel: byId('pause-label'),
  report: byId<HTMLButtonElement>('report'),
};

let tabId: number | null = null;
let state: PageState | null = null;
let listSignature = '';
let view: 'findings' | 'help' | null = null;

async function findTab(): Promise<number | null> {
  if (forcedTab !== null && /^\d+$/.test(forcedTab)) return Number(forcedTab);
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}

/** Sends a request to the tab's content script. Null when there is none to answer. */
async function ask(request: ContentRequest): Promise<PageState | null> {
  if (tabId === null) return null;
  try {
    const reply: unknown = await browser.tabs.sendMessage(tabId, request);
    return isPageState(reply) ? reply : null;
  } catch {
    return null;
  }
}

async function act(request: ContentRequest): Promise<void> {
  render(await ask(request));
}

function render(next: PageState | null): void {
  state = next;
  const shown = next?.findings.filter((f) => f.status !== 'dismissed') ?? [];
  const open = shown.filter((f) => f.status === 'open');
  const fixable = open.filter((f) => f.fix).length;
  const hidden = (next?.findings.length ?? 0) - shown.length;

  let status: string;
  let hint = '';
  if (!next) {
    status = S.popupUnavailable;
    hint = S.popupUnavailableHint;
  } else if (next.paused) {
    status = S.popupPaused(next.hostname);
  } else if (open.length > 0) {
    status = S.popupCount(open.length);
  } else {
    status = shown.length > 0 ? S.popupAllHandled : S.popupNone;
  }
  if (ui.status.textContent !== status) ui.status.textContent = status;
  ui.hint.textContent = hint;
  ui.hint.hidden = hint === '';

  ui.fixAll.hidden = fixable === 0;
  ui.fixAll.textContent = S.fixAll(fixable);
  ui.showHidden.hidden = hidden === 0;
  ui.showHidden.textContent = S.showHidden(hidden);

  ui.pauseRow.hidden = !next || next.hostname === '';
  if (next) {
    ui.pause.checked = next.paused;
    ui.pauseLabel.textContent = next.hostname ? S.pauseSite(next.hostname) : S.pauseThisSite;
  }

  const signature = findingsSignature(shown);
  if (signature === listSignature) return;
  listSignature = signature;

  const focusedKey = document.activeElement?.getAttribute('data-key') ?? null;
  ui.list.replaceChildren(...shown.map((finding) => createFindingItem(document, finding)));
  ui.list.hidden = shown.length === 0;
  if (focusedKey) restoreFocus(focusedKey);
}

/** After the list is rebuilt, puts focus back on the same control or the nearest thing to it. */
function restoreFocus(previousKey: string): void {
  if (document.activeElement && document.activeElement !== document.body) return;
  const id = previousKey.slice(0, previousKey.lastIndexOf(':'));
  for (const key of [previousKey, `${id}:undo`, `${id}:fix`, `${id}:title`]) {
    const node = Array.from(ui.list.querySelectorAll<HTMLElement>('[data-key]')).find(
      (candidate) => candidate.getAttribute('data-key') === key,
    );
    if (node) {
      node.focus();
      return;
    }
  }
  focusStatus();
}

function focusStatus(): void {
  ui.status.setAttribute('tabindex', '-1');
  ui.status.focus();
}

function wire(): void {
  ui.list.addEventListener('click', (event) => {
    const button = (event.target as Element | null)?.closest('[data-action]');
    if (!button) return;
    const id = button.getAttribute('data-id') ?? '';
    const action = button.getAttribute('data-action');
    if (action === 'fix' || action === 'undo' || action === 'dismiss' || action === 'show') {
      void act({ type: action, id });
    }
  });
  ui.fixAll.addEventListener('click', () => {
    void act({ type: 'fix-all' }).then(() => {
      if (ui.fixAll.hidden) focusStatus();
    });
  });
  ui.showHidden.addEventListener('click', () => void act({ type: 'restore-dismissed' }));

  ui.pause.addEventListener('change', () => {
    const host = state?.hostname;
    if (!host) return;
    void updateSettings((current) => withHost(current, 'pausedSites', host, ui.pause.checked)).then(refreshSoon);
  });

  ui.openSettings.addEventListener('click', () => void browser.runtime.openOptionsPage());
  // The form opens on the page itself, so this window gets out of the way.
  ui.report.addEventListener('click', () => {
    if (tabId === null) return;
    void act({ type: 'start-report' }).then(() => {
      if (!inTab) window.close();
    });
  });

  onSettingsChanged(refreshSoon);
}

function showView(next: 'findings' | 'help'): void {
  view = next;
  ui.findingsView.hidden = next !== 'findings';
  ui.foot.hidden = next !== 'findings';
  ui.helpView.hidden = next !== 'help';
}

// --- Show us where it hurts (Chromium builds) --------------------------------

/** Unsent help requests, kept while the popup is closed. */
const drafts = import.meta.env.HELP ? sessionDrafts() : null;
let helpPanel: HelpPanel | null = null;
let helpOpening: Promise<HelpPanel> | null = null;
/** A request was kept for this tab when the popup opened. */
let draftKept = false;

function tellBackground(message: HelpRequest): Promise<unknown> {
  return browser.runtime.sendMessage(message).catch(() => null);
}

async function recordStatus(): Promise<RecordStatus | null> {
  const status = await tellBackground({ type: 'help-record-status' });
  return isRecordStatus(status) ? status : null;
}

/** "Show us where it hurts", or "Continue your help request" when one is under way. */
function refreshHelpEntry(): void {
  const started = helpPanel ? helpPanel.started : draftKept;
  ui.helpOpen.textContent = started ? S.popupHelpContinue : S.popupHelp;
  ui.helpHint.textContent = started ? S.popupHelpDraft : S.popupHelpHint(loadHelpRules().practice);
}

/** The requester stopped, from here, the recording of another tab. */
let stoppedElsewhere = false;

/** Says whether a tab is being recorded for a help request, with a way to stop. */
async function refreshRecording(): Promise<void> {
  const status = await recordStatus();
  const recording = status?.recording === true;
  const here = recording && status?.tabId === tabId;
  if (recording) stoppedElsewhere = false;
  const text = recording ? (here ? S.popupRecording : S.popupRecordingElsewhere) : stoppedElsewhere ? S.popupRecordingStoppedElsewhere : '';
  if (ui.recordingStatus.textContent !== text) ui.recordingStatus.textContent = text;
  ui.recordingRow.hidden = text === '';
  ui.recordStop.hidden = !recording;
  helpPanel?.otherTabRecording(recording && !here);
}

/** Stops the recording. One of this tab shows in its form; one of another tab waits there. */
async function stopFromHere(): Promise<void> {
  const status = await recordStatus();
  const here = status?.recording === true && status.tabId === tabId;
  await tellBackground({ type: 'help-record-stop' });
  stoppedElsewhere = !here;
  await refreshRecording();
  if (here) {
    await openHelp(true);
  } else {
    ui.recordingStatus.setAttribute('tabindex', '-1');
    ui.recordingStatus.focus();
  }
}

/** Shows the help form, made the first time from the kept draft (or `stored`, when already read). */
async function openHelp(focus: boolean, stored?: HelpDraft | null): Promise<void> {
  if (!import.meta.env.HELP || !drafts) return;
  let made = false;
  if (!helpPanel || helpPanel.finished) {
    made = helpOpening === null;
    helpOpening ??= (async () => {
      const draft = stored !== undefined ? stored : tabId === null ? null : await drafts.load(tabId);
      // The form, and the only network code, load only now.
      const { createHelpView } = await import('./help-form');
      return createHelpView({
        root: ui.helpView,
        tabId,
        address: state?.address ?? '',
        draft,
        drafts,
        back: showFindings,
        canClose: !inTab,
      });
    })().finally(() => {
      helpOpening = null;
    });
    helpPanel = await helpOpening;
  }
  showView('help');
  helpPanel.shown();
  if (focus) helpPanel.focus();
  // Then what the draft held, on screen: a recording to check (it takes the focus), or the case number.
  if (made) void helpPanel.start();
}

function showFindings(): void {
  showView('findings');
  refreshHelpEntry();
  ui.helpOpen.focus();
}

async function startHelp(): Promise<void> {
  if (!import.meta.env.HELP || !drafts) return;
  ui.helpEntry.hidden = false;
  // The entry stays at the bottom while the findings scroll: what the keyboard
  // reaches is scrolled into view above it, never under it.
  new ResizeObserver(() => {
    document.documentElement.style.scrollPaddingBottom = `${ui.helpEntry.offsetHeight + 8}px`;
  }).observe(ui.helpEntry);
  ui.recordStop.textContent = S.popupStopRecording;
  ui.helpOpen.addEventListener('click', () => void openHelp(true));
  ui.recordStop.addEventListener('click', () => void stopFromHere());
  const [draft, status] = await Promise.all([tabId === null ? null : drafts.load(tabId), recordStatus()]);
  draftKept = draft !== null;
  refreshHelpEntry();
  void refreshRecording();
  // Back where the requester left off: the form (and a recording to check), or the case number.
  const recordingHere = status?.recording === true && status.tabId === tabId;
  if (draft?.open || draft?.sent || (recordingHere && !draft)) await openHelp(true, draft);
}

/** The content script reacts to a settings change a moment later. Ask it again then. */
function refreshSoon(): void {
  setTimeout(() => void refresh(), 250);
}

async function refresh(): Promise<void> {
  render(await ask({ type: 'get-state' }));
}

async function main(): Promise<void> {
  adoptPageStyles(document);
  document.title = S.popupDocumentTitle(PRODUCT_NAME);
  ui.title.textContent = PRODUCT_NAME;
  ui.pageHeading.textContent = S.popupPageHeading;
  ui.status.textContent = S.popupChecking;
  ui.openSettings.textContent = S.settings;
  ui.report.textContent = S.reportOpen;

  tabId = await findTab();
  wire();
  try {
    // The page's address comes with its findings; the help form starts with it.
    await refresh();
    if (import.meta.env.HELP) await startHelp();
  } finally {
    if (view === null) showView('findings');
  }
  // Pages change (timers tick, pop-ups appear). Keep the list current while the popup is open.
  setInterval(() => {
    void refresh();
    if (import.meta.env.HELP) void refreshRecording();
  }, REFRESH_MS);
}

void main();
