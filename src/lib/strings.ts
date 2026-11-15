import type { Severity } from '@/types';

/**
 * User-facing interface text, in one place so it can be translated later.
 * The product name is never written here; callers pass `PRODUCT_NAME` in.
 * Explanations of findings are not here either: they live in `src/rules/*.json`.
 */
export const STRINGS = {
  findings: (count: number) => (count === 1 ? '1 finding' : `${count} findings`),
  noOpenFindings: 'No open findings',
  launcherLabel: (product: string, open: number) =>
    open > 0
      ? `${product}: ${open === 1 ? '1 finding' : `${open} findings`} on this page. Open the list.`
      : `${product}: no open findings on this page. Open the list.`,
  panelTitle: (product: string, open: number) =>
    `${product}: ${open === 1 ? '1 finding' : `${open} findings`}`,
  panelIntro: 'Things on this page that may be trying to trick you.',
  panelEmpty: 'Nothing is flagged on this page right now.',
  closePanel: 'Close',
  closePanelLabel: 'Close the findings list',
  badgeLabel: (number: number, title: string) => `Finding ${number}: ${title}. Show details.`,
  severity: {
    high: 'High concern',
    medium: 'Medium concern',
    low: 'Low concern',
  } satisfies Record<Severity, string>,
  onThePage: 'On the page:',
  fixed: 'Fixed',
  undo: 'Undo',
  showOnPage: 'Show on page',
  hide: 'Hide',
  fixAll: (count: number) => `Fix all (${count})`,
  showHidden: (count: number) => `Show hidden (${count})`,
  settings: 'Settings',
  noFix: 'No automatic fix for this one.',

  // Status messages, read out by screen readers.
  saidFixed: (title: string) => `Fixed: ${title}.`,
  saidFixFailed: 'That could not be fixed. The page did not allow the change.',
  saidUndone: (title: string) => `Undone: ${title}.`,
  saidHidden: (title: string) => `Hidden: ${title}.`,
  saidFixedAll: (count: number) => (count === 1 ? '1 finding fixed.' : `${count} findings fixed.`),
  saidRestored: 'Hidden findings are shown again.',
  saidShown: (number: number) => `Scrolled to finding ${number}.`,
  saidNotOnScreen: 'That item is no longer visible on the page.',

  // Lookalike-domain banner.
  bannerTitle: 'This may be a fake website',
  bannerRegionLabel: 'Web address warning',
  bannerLeave: 'Leave this page',
  bannerDismiss: 'Dismiss',
  bannerDismissLabel: 'Dismiss this warning',
  bannerStay: 'Do not warn me on this site',
  saidBannerDismissed: 'Warning closed. It is still in the list of findings.',
  bannerNote: (product: string) => `${product} checked the address on your device. Nothing was sent anywhere.`,

  // Toolbar popup.
  popupDocumentTitle: (product: string) => `${product}: findings on this page`,
  popupPageHeading: 'This page',
  popupChecking: 'Checking this page…',
  popupNone: 'Nothing is flagged on this page.',
  popupAllHandled: 'Nothing left to fix on this page.',
  popupCount: (open: number) => (open === 1 ? '1 finding on this page.' : `${open} findings on this page.`),
  popupUnavailable: 'This page cannot be checked.',
  popupUnavailableHint:
    'Add-ons are not allowed on browser pages or in the extension store. If you just installed this one, reload the page.',
  popupPaused: (host: string) => `Paused on ${host}. Nothing is checked or changed here.`,
  pauseThisSite: 'Pause on this site',
  pauseSite: (host: string) => `Pause on ${host}`,
  detectorsHeading: 'What to look for',
  onDevice: 'Everything runs on your device. Nothing is sent anywhere.',

  // Options page.
  optionsDocumentTitle: (product: string) => `${product} settings`,
  optionsDetectorsHelp: 'Switch off anything you do not want checked. Changes apply right away.',
  optionsDisplayHeading: 'On the page',
  optionsBadges: 'Show numbered badges next to findings',
  optionsBadgesHelp: 'The list of findings is always available from the button in the corner and from the toolbar.',
  optionsPausedHeading: 'Paused sites',
  optionsPausedHelp: 'Nothing is checked or changed on these sites. Pause a site from the toolbar button while you are on it.',
  optionsPausedEmpty: 'No sites are paused.',
  optionsTrustedHeading: 'Sites you asked not to be warned about',
  optionsTrustedHelp: 'You were warned that these addresses look like a well-known site, and asked not to be warned again. Remove one to bring the warning back.',
  optionsTrustedEmpty: 'None.',
  optionsRemove: 'Remove',
  optionsRemoveLabel: (host: string) => `Remove ${host}`,
  optionsRemoved: (host: string) => `Removed ${host}.`,
  optionsSaved: 'Saved.',
  optionsPrivacyHeading: 'Privacy',
  optionsPrivacy: (product: string) => [
    `${product} works fully on your device. It makes no network requests, and has no analytics, no telemetry and no account.`,
    'It never reads what you type, and it never touches password fields.',
    'It stores three things, in this browser only: your settings; the sites you paused or asked not to be warned about; and, for pages with sale timers, a short code that stands for the page and timer, the time shown, and when. That last one is how it spots timers that start over. It is forgotten after 24 hours.',
  ],
  optionsTimerCount: (count: number) =>
    count === 0
      ? 'No timers are remembered right now.'
      : count === 1
        ? '1 timer is remembered right now.'
        : `${count} timers are remembered right now.`,
  optionsForgetTimers: 'Forget remembered timers',
  optionsForgot: (count: number) => (count === 1 ? 'Forgot 1 timer.' : `Forgot ${count} timers.`),
  optionsAboutHeading: 'About',
  optionsVersion: (product: string, version: string) => `${product} ${version}`,
  optionsBuiltBy: 'Built by a11ypract.org, an accessibility practice.',
} as const;
