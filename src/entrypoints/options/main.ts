import { browser } from 'wxt/browser';
import { PRODUCT_NAME } from '@/brand';
import {
  clearReports,
  clearTimerRecords,
  countTimerRecords,
  loadReports,
  loadSettings,
  onSettingsChanged,
  updateSettings,
} from '@/lib/ext-storage';
import { withHost, type Settings } from '@/lib/settings';
import { STRINGS as S } from '@/lib/strings';
import { h } from '@/overlay/finding-item';
import { downloadJson } from '@/report/download';
import { detectorMetas, loadRules } from '@/rules';
import { HELP_AVAILABLE } from '@/help/available';
import { loadHelpRules } from '@/rules/help';
import { renderDetectorToggles, syncDetectorToggles } from '@/ui/detector-toggles';
import { adoptPageStyles } from '@/ui/page-styles';

/**
 * Options page: every setting, the privacy statement, and a way to see and
 * delete the little that is stored. Changes are saved as they are made and
 * reach open tabs at once.
 */

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`options page is missing #${id}`);
  return el as T;
}

const ui = {
  title: byId('title'),
  saved: byId('saved'),
  detectorsHeading: byId('detectors-heading'),
  detectorsHelp: byId('detectors-help'),
  detectors: byId('detectors'),
  displayHeading: byId('display-heading'),
  badges: byId<HTMLInputElement>('badges'),
  badgesLabel: byId('badges-label'),
  badgesHelp: byId('badges-help'),
  record: byId<HTMLInputElement>('record'),
  recordLabel: byId('record-label'),
  recordHelp: byId('record-help'),
  pausedHeading: byId('paused-heading'),
  pausedHelp: byId('paused-help'),
  pausedEmpty: byId('paused-empty'),
  pausedList: byId('paused-list'),
  trustedHeading: byId('trusted-heading'),
  trustedHelp: byId('trusted-help'),
  trustedEmpty: byId('trusted-empty'),
  trustedList: byId('trusted-list'),
  privacyHeading: byId('privacy-heading'),
  privacy: byId('privacy'),
  timerCount: byId('timer-count'),
  forgetTimers: byId<HTMLButtonElement>('forget-timers'),
  reportsHeading: byId('reports-heading'),
  reportsHelp: byId('reports-help'),
  reportCount: byId('report-count'),
  reportsDownload: byId<HTMLButtonElement>('reports-download'),
  reportsDelete: byId<HTMLButtonElement>('reports-delete'),
  aboutHeading: byId('about-heading'),
  version: byId('version'),
  builtBy: byId('built-by'),
};

/** Tells the user, and their screen reader, that something happened. */
function announce(message: string): void {
  ui.saved.textContent = ui.saved.textContent === message ? `${message}​` : message;
}

function renderHostList(
  list: HTMLElement,
  empty: HTMLElement,
  hosts: string[],
  key: 'pausedSites' | 'trustedLookalikes',
  heading: HTMLElement,
): void {
  empty.hidden = hosts.length > 0;
  list.hidden = hosts.length === 0;
  list.replaceChildren(
    ...hosts.map((host) => {
      const remove = h(
        document,
        'button',
        { class: 'btn', type: 'button', 'aria-label': S.optionsRemoveLabel(host) },
        S.optionsRemove,
      );
      remove.addEventListener('click', () => {
        void updateSettings((current) => withHost(current, key, host, false)).then((next) => {
          render(next);
          announce(S.optionsRemoved(host));
          // The button that had focus is gone. Move to the section heading.
          heading.setAttribute('tabindex', '-1');
          heading.focus();
        });
      });
      return h(document, 'li', {}, h(document, 'code', {}, host), remove);
    }),
  );
}

function render(settings: Settings): void {
  syncDetectorToggles(ui.detectors, settings);
  ui.badges.checked = settings.showBadges;
  ui.record.checked = settings.recordActions;
  renderHostList(ui.pausedList, ui.pausedEmpty, settings.pausedSites, 'pausedSites', ui.pausedHeading);
  renderHostList(ui.trustedList, ui.trustedEmpty, settings.trustedLookalikes, 'trustedLookalikes', ui.trustedHeading);
}

async function renderTimerCount(): Promise<void> {
  const count = await countTimerRecords();
  ui.timerCount.textContent = S.optionsTimerCount(count);
  ui.forgetTimers.disabled = count === 0;
}

async function renderReportCount(): Promise<void> {
  const count = (await loadReports()).length;
  ui.reportCount.textContent = S.optionsReportCount(count);
  ui.reportsDownload.disabled = count === 0;
  ui.reportsDelete.disabled = count === 0;
}

async function main(): Promise<void> {
  adoptPageStyles(document);
  document.title = S.optionsDocumentTitle(PRODUCT_NAME);
  ui.title.textContent = S.optionsDocumentTitle(PRODUCT_NAME);

  ui.detectorsHeading.textContent = S.detectorsHeading;
  ui.detectorsHelp.textContent = S.optionsDetectorsHelp;
  ui.displayHeading.textContent = S.optionsDisplayHeading;
  ui.badgesLabel.textContent = S.optionsBadges;
  ui.badgesHelp.textContent = S.optionsBadgesHelp;
  ui.recordLabel.textContent = S.optionsRecord;
  ui.recordHelp.textContent = S.optionsRecordHelp;
  ui.record.addEventListener('change', () => {
    void updateSettings((current) => ({ ...current, recordActions: ui.record.checked })).then(() =>
      announce(S.optionsSaved),
    );
  });
  ui.pausedHeading.textContent = S.optionsPausedHeading;
  ui.pausedHelp.textContent = S.optionsPausedHelp;
  ui.pausedEmpty.textContent = S.optionsPausedEmpty;
  ui.trustedHeading.textContent = S.optionsTrustedHeading;
  ui.trustedHelp.textContent = S.optionsTrustedHelp;
  ui.trustedEmpty.textContent = S.optionsTrustedEmpty;
  ui.privacyHeading.textContent = S.optionsPrivacyHeading;
  ui.privacy.replaceChildren(
    ...S.optionsPrivacy(PRODUCT_NAME, HELP_AVAILABLE ? loadHelpRules().practice : null).map((paragraph) => h(document, 'p', { class: 'prose' }, paragraph)),
  );
  ui.forgetTimers.textContent = S.optionsForgetTimers;
  ui.reportsHeading.textContent = S.optionsReportsHeading;
  ui.reportsHelp.textContent = S.optionsReportsHelp;
  ui.reportsDownload.textContent = S.optionsReportsDownload;
  ui.reportsDelete.textContent = S.optionsReportsDelete;
  ui.reportsDownload.addEventListener('click', () => {
    void loadReports().then((reports) =>
      downloadJson(document, `${PRODUCT_NAME.toLowerCase()}-reports.json`, { schema: 1, reports }),
    );
  });
  ui.reportsDelete.addEventListener('click', () => {
    void clearReports().then((count) => {
      announce(S.optionsReportsDeleted(count));
      void renderReportCount();
      ui.reportsHeading.setAttribute('tabindex', '-1');
      ui.reportsHeading.focus();
    });
  });
  void renderReportCount();
  ui.aboutHeading.textContent = S.optionsAboutHeading;
  ui.version.textContent = S.optionsVersion(PRODUCT_NAME, browser.runtime.getManifest().version);
  ui.builtBy.textContent = S.optionsBuiltBy;

  const settings = await loadSettings();
  renderDetectorToggles(ui.detectors, detectorMetas(loadRules()), settings, () => announce(S.optionsSaved));
  render(settings);
  await renderTimerCount();

  ui.badges.addEventListener('change', () => {
    void updateSettings((current) => ({ ...current, showBadges: ui.badges.checked })).then(() =>
      announce(S.optionsSaved),
    );
  });

  ui.forgetTimers.addEventListener('click', () => {
    void clearTimerRecords().then(async (count) => {
      await renderTimerCount();
      announce(S.optionsForgot(count));
      ui.timerCount.setAttribute('tabindex', '-1');
      ui.timerCount.focus();
    });
  });

  // Settings can change in the popup or another tab while this page is open.
  onSettingsChanged(render);
}

void main();
