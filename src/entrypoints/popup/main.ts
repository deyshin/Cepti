import { browser } from 'wxt/browser';
import { PRODUCT_NAME } from '@/brand';
import { loadSettings, onSettingsChanged, updateSettings } from '@/lib/ext-storage';
import { HELP_AVAILABLE } from '@/help/available';
import { isPageState, isRecordStatus, type ContentRequest, type HelpRequest, type PageState } from '@/lib/messages';
import { withHost, type Settings } from '@/lib/settings';
import { STRINGS as S } from '@/lib/strings';
import { createFindingItem, findingsSignature } from '@/overlay/finding-item';
import { detectorMetas, loadRules } from '@/rules';
import { loadHelpRules } from '@/rules/help';
import { renderDetectorToggles, syncDetectorToggles } from '@/ui/detector-toggles';
import { adoptPageStyles } from '@/ui/page-styles';

/**
 * Toolbar popup: the findings for the current tab, "Fix all", a switch per
 * detector, and "Pause on this site".
 *
 * It holds no state of its own. Everything shown comes from the tab's content
 * script, and every action is a message to it. Nothing leaves the browser.
 */

const REFRESH_MS = 1500;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`popup is missing #${id}`);
  return el as T;
}

const ui = {
  title: byId('title'),
  pageHeading: byId('page-heading'),
  status: byId('status'),
  hint: byId('hint'),
  list: byId('list'),
  fixAll: byId<HTMLButtonElement>('fix-all'),
  showHidden: byId<HTMLButtonElement>('show-hidden'),
  pauseRow: byId('pause-row'),
  pause: byId<HTMLInputElement>('pause'),
  pauseLabel: byId('pause-label'),
  detectorsSummary: byId('detectors-summary'),
  detectors: byId('detectors'),
  onDevice: byId('on-device'),
  helpSection: byId('help-section'),
  helpHeading: byId('help-heading'),
  helpHint: byId('help-hint'),
  helpOpen: byId<HTMLButtonElement>('help-open'),
  recordingStatus: byId('recording-status'),
  recordStop: byId<HTMLButtonElement>('record-stop'),
  report: byId<HTMLButtonElement>('report'),
  openSettings: byId<HTMLButtonElement>('open-settings'),
};

let tabId: number | null = null;
let state: PageState | null = null;
let listSignature = '';

async function findTab(): Promise<number | null> {
  // Tests open the popup in a tab of its own and say which tab to show.
  const forced = new URLSearchParams(location.search).get('tabId');
  if (forced !== null && /^\d+$/.test(forced)) return Number(forced);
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
  ui.status.setAttribute('tabindex', '-1');
  ui.status.focus();
}

function wire(settings: Settings): void {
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
      if (ui.fixAll.hidden) {
        ui.status.setAttribute('tabindex', '-1');
        ui.status.focus();
      }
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
      if (!new URLSearchParams(location.search).has('tabId')) window.close();
    });
  });

  renderDetectorToggles(ui.detectors, detectorMetas(loadRules()), settings, refreshSoon);
  onSettingsChanged((next) => {
    syncDetectorToggles(ui.detectors, next);
    refreshSoon();
  });
}

// --- Show us where it hurts ---------------------------------------------------

function tellBackground(message: HelpRequest): Promise<unknown> {
  return browser.runtime.sendMessage(message).catch(() => null);
}

/** Shows whether a tab is being recorded for a help request, with a way to stop. */
async function refreshRecording(): Promise<void> {
  const status = await tellBackground({ type: 'help-record-status' });
  const recording = isRecordStatus(status) && status.recording;
  const text = !recording ? '' : status.tabId === tabId ? S.popupRecording : S.popupRecordingElsewhere;
  if (ui.recordingStatus.textContent !== text) ui.recordingStatus.textContent = text;
  ui.recordingStatus.hidden = !recording;
  ui.recordStop.hidden = !recording;
}

function wireHelp(): void {
  if (!HELP_AVAILABLE) return;
  ui.helpSection.hidden = false;
  ui.helpHeading.textContent = S.popupHelp;
  ui.helpOpen.textContent = S.popupHelp;
  ui.helpHint.textContent = S.popupHelpHint(loadHelpRules().practice);
  ui.recordStop.textContent = S.popupStopRecording;
  ui.helpOpen.addEventListener('click', () => {
    if (tabId === null) return;
    // Pressing the toolbar button also lets the help page record this tab (activeTab).
    void tellBackground({ type: 'help-open', tabId }).then(() => {
      if (!new URLSearchParams(location.search).has('tabId')) window.close();
    });
  });
  ui.recordStop.addEventListener('click', () => {
    void tellBackground({ type: 'help-record-stop' }).then(() => refreshRecording());
  });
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
  ui.detectorsSummary.textContent = S.detectorsHeading;
  ui.onDevice.textContent = HELP_AVAILABLE ? S.onDeviceHelp : S.onDevice;
  ui.openSettings.textContent = S.settings;
  ui.report.textContent = S.reportOpen;

  const [settings, id] = await Promise.all([loadSettings(), findTab()]);
  tabId = id;
  wire(settings);
  wireHelp();
  await Promise.all([refresh(), HELP_AVAILABLE ? refreshRecording() : undefined]);
  // Pages change (timers tick, pop-ups appear). Keep the list current while the popup is open.
  setInterval(() => {
    void refresh();
    if (HELP_AVAILABLE) void refreshRecording();
  }, REFRESH_MS);
}

void main();
