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
  bannerLeave: 'Leave this page',
  bannerStay: 'Stay on this page',
  bannerNote: (product: string) => `${product} checked the address on your device. Nothing was sent anywhere.`,
} as const;
