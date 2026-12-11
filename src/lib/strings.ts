import type { BuilderChoice } from '@/help/form';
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

  // Report this page.
  reportOpen: 'Report this page',
  reportTitle: 'Report this page',
  reportIntro: 'Describe what was wrong here. The report is saved on your device only. Nothing is sent anywhere.',
  reportReasonLegend: 'What was wrong?',
  reportReasons: {
    deceptive: 'It tried to trick me',
    confusing: 'It was confusing',
    unclear: 'Something was unclear',
    blocked: 'I could not do what I came to do',
  },
  reportNoteLabel: 'What happened? (optional)',
  reportNoteHelp: 'Your own words. Emails, phone numbers and card numbers are removed.',
  reportPick: 'Point at the part of the page',
  reportPickAgain: 'Point at a different part',
  reportPicked: (selector: string) => `Marked: ${selector}`,
  reportNotPicked: 'No part of the page is marked. The report will describe the page as a whole.',
  reportPickHint: 'Click the part of the page you mean. With a keyboard: Tab to it and press Enter. Escape cancels.',
  reportWords: 'Include the words on that part of the page',
  reportWordsHelp: 'Left off, every letter is replaced by an x. Text you typed into the page is never included.',
  reportShot: 'Include a picture of the page as it looks now',
  reportShotHelp: 'The picture shows everything on screen, including anything typed. Take it before you type something private.',
  reportShotFailed: 'The picture could not be taken. Open the report from the toolbar button and try again.',
  reportShotAlt: 'The picture that will be saved',
  reportShotSummary: (kilobytes: number) => `(picture of the page, ${kilobytes} KB)`,
  reportRecording: 'Include a recording of the last moments on this page',
  reportRecordingHelp: 'About the last half minute. All text and everything typed is masked in it.',
  reportRecordingOff: 'Recording is off. Switch it on in Settings to include what happened before a report.',
  reportRecordingSummary: (events: number) => `(recording of the last moments, ${events} events, text masked)`,
  reportPreviewLabel: 'Everything that will be saved',
  reportSave: 'Save report',
  reportCancel: 'Cancel',
  saidReportSaved: 'Report saved to your device.',
  saidPickCancelled: 'Nothing was marked.',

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
  onDeviceHelp: 'Everything runs on your device. Nothing is sent unless you send a help request.',
  popupHelp: 'Show us where it hurts',
  popupHelpHint: (practice: string) => `Ask ${practice} for help with a problem on this page.`,
  popupHelpContinue: 'Continue your help request',
  popupHelpDraft: 'Your help request is not sent yet.',
  popupRecording: 'This page is being recorded for your help request.',
  popupRecordingElsewhere: 'Another tab is being recorded for your help request.',
  popupRecordingStoppedElsewhere: 'Recording stopped. Your help request is on the tab you recorded.',
  popupStopRecording: 'Stop recording',

  // Options page.
  optionsDocumentTitle: (product: string) => `${product} settings`,
  optionsDetectorsHelp: 'Switch off anything you do not want checked. Changes apply right away.',
  optionsDisplayHeading: 'On the page',
  optionsBadges: 'Show numbered badges next to findings',
  optionsBadgesHelp: 'The list of findings is always available from the button in the corner and from the toolbar.',
  optionsRecord: 'Keep a short recording for reports',
  optionsRecordHelp:
    'Remembers about the last half minute on each page, so a report can show what led up to it. All text and everything typed is masked. It stays in memory, is never stored or sent, and is dropped when you leave the page. It makes pages a little heavier.',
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
  /** `practice` is null in builds without "Show us where it hurts". */
  optionsPrivacy: (product: string, practice: string | null) =>
    practice === null
      ? [
          `${product} works fully on your device. It makes no network requests, and has no analytics, no telemetry and no account.`,
          'It can take a picture of a tab only when you ask for one in a report, and only after you pressed its toolbar button on that tab.',
          'It never reads what you type, and it never touches password fields.',
          'It stores four things, in this browser only: your settings; the sites you paused or asked not to be warned about; reports you chose to save; and, for pages with sale timers, a short code that stands for the page and timer, the time shown, and when. That last one is how it spots timers that start over. It is forgotten after 24 hours.',
        ]
      : [
          `${product} checks pages fully on your device. It has no analytics, no telemetry and no account.`,
          `It uses the network for one thing: a help request you send with “Show us where it hurts”. Then it sends ${practice} your answers on the help form, and the pictures or recording you chose to add, and nothing else.`,
          'It can take a picture of a tab or record it only when you ask, and only after you pressed its toolbar button on that tab. While it does, text boxes on that page are blurred. A help request you have not sent, with its recording and pictures, stays in memory until you send it, delete it or close its tab.',
          'It never reads what you type into websites, and it never touches password fields.',
          'It stores these things, in this browser only: your settings; the sites you paused or asked not to be warned about; reports you chose to save; while a tab is recorded, which tab it is; and, for pages with sale timers, a short code that stands for the page and timer, the time shown, and when. That last one is how it spots timers that start over. It is forgotten after 24 hours.',
        ],
  optionsTimerCount: (count: number) =>
    count === 0
      ? 'No timers are remembered right now.'
      : count === 1
        ? '1 timer is remembered right now.'
        : `${count} timers are remembered right now.`,
  optionsForgetTimers: 'Forget remembered timers',
  optionsForgot: (count: number) => (count === 1 ? 'Forgot 1 timer.' : `Forgot ${count} timers.`),
  optionsReportsHeading: 'Reports',
  optionsReportsHelp: 'Reports you saved with “Report this page”. They stay in this browser until you delete them.',
  optionsReportCount: (count: number) =>
    count === 0 ? 'No reports are saved.' : count === 1 ? '1 report is saved.' : `${count} reports are saved.`,
  optionsReportsDownload: 'Download all reports',
  optionsReportsDelete: 'Delete all reports',
  optionsReportsDeleted: (count: number) => (count === 1 ? 'Deleted 1 report.' : `Deleted ${count} reports.`),
  optionsAboutHeading: 'About',
  optionsVersion: (product: string, version: string) => `${product} ${version}`,
  optionsBuiltBy: 'Built by a11ypract.org, an accessibility practice.',
} as const;

/**
 * Text of "Show us where it hurts": the help form in the toolbar popup and the
 * recording bar on the page. Requests go to an accessibility practice, so the
 * words follow its voice: requesters, never patients; tools and tasks, never a
 * diagnosis; no promise that "urgent" is faster; never "they" for one person.
 * The answers the popup shares with the web form at a11ypract.org/request-help
 * use the form's words.
 */
export const HELP_STRINGS = {
  title: 'Show us where it hurts',
  backLabel: 'Back to the findings',
  intro: (practice: string) => `Your request goes to ${practice}. A real person reads every one.`,

  storyLabel: 'What went wrong? (required)',
  storyHint: 'In your own words. Typing and dictation both work.',

  showLegend: 'Show us (optional)',
  showHint: (minutes: number) =>
    `Record this tab for up to ${minutes} minutes, or take a picture. Text boxes on the page are blurred. There's no sound, so screen reader speech isn't recorded.`,
  recordStart: 'Record this tab',
  recordStop: 'Stop recording',
  recordStarting: 'Starting the recording…',
  recordCollecting: 'Getting your recording…',
  recordGoing: (shortcut: string) =>
    `Recording this tab. Show us the problem on the page, then press Stop recording at the bottom of the page${shortcut ? ` or press ${shortcut}` : ''}.`,
  recordElsewhere: 'Another tab is being recorded for a help request. Stop that recording first.',
  recordNoPermission: (product: string) =>
    `To record this page, close this, press the ${product} button in the toolbar again, and try once more.`,
  pictureNoPermission: (product: string) =>
    `To take a picture of this page, close this, press the ${product} button in the toolbar again, and try once more.`,
  recordBusy: 'Another recording or picture is in progress. Finish it first.',
  recordUnsupported: "This browser can't record pages. You can take a picture instead.",
  recordTabGone: "This page's tab is closed. Open the page again and start there.",
  recordFailed: "The recording didn't start. Try again, or take a picture instead.",
  recordLost: 'The recording was lost. Please record it again.',
  recordStopped: {
    asked: 'Recording stopped.',
    time: (minutes: number) => `Recording stopped at the ${minutes}-minute limit.`,
    size: 'Recording stopped: it reached the size limit.',
    'tab-closed': "Recording stopped because the page's tab closed.",
    ended: 'Recording stopped: the page could no longer be recorded.',
    error: 'Recording stopped because of a problem. What was recorded so far is below.',
  },
  previewLabel: 'Your recording',
  previewHint: 'Watch it before you send it, and trim it to the part that shows the problem. Recording again replaces it.',
  checkPersonal: 'Only text boxes are blurred. Look for anything personal, like your address, before you send.',
  trimLegend: 'Trim',
  trimStart: 'Start',
  trimEnd: 'End',
  trimSummary: (start: string, end: string, length: string) => `Sends ${length}: from ${start} to ${end}.`,
  recordingSize: (size: string) => `About ${size}.`,
  deleteRecording: 'Delete recording',
  saidRecordingDeleted: 'Recording deleted.',
  saidRecordingReady: 'Your recording is ready to check.',

  takePicture: 'Take a picture',
  takingPicture: 'Taking a picture…',
  pictureOfPage: (n: number) => `Picture ${n}, of the page`,
  removePicture: (n: number) => `Remove picture ${n}`,
  saidPictureAdded: (n: number) => `Picture ${n} added.`,
  saidPictureRemoved: (n: number, left: number) =>
    `Picture ${n} removed. ${left === 1 ? '1 picture' : `${left} pictures`} left.`,
  pictureFailed: "The picture couldn't be taken. Try again.",
  tooManyPictures: (max: number) => `Send up to ${max} pictures at a time. You can reply to your confirmation email with more.`,
  picturesNotKept: "These pictures can't be kept while this is closed. Send your request before you click away.",
  picturesTooBig: (total: string, limit: string) =>
    `Your pictures add up to ${total}, and the limit is ${limit}. Remove one, and send it later by replying to your confirmation email.`,

  emailLabel: 'Your email (optional)',
  emailHint: 'For your case number and our reply.',

  moreSummary: 'More choices',
  whereLabel: 'Page',
  whereHint: 'Without anything after a ? or #. Change it if the problem was somewhere else.',
  setupLabel: 'Your device, browser and tools',
  setupHint: 'We filled in your browser. Add a screen reader, zoom or voice control if you use one.',
  nameLabel: 'Your name',
  nameHint: "Or what you'd like us to call you.",
  urgentLabel: 'It blocks health care, money, housing, benefits or safety',
  urgentDanger: 'If you are in danger, call 911 or your local emergency number.',
  followLabel: 'Email me updates about the conditions my report helps document',
  followHint: 'A condition is a pattern we see in many apps and sites. Unsubscribe anytime. Needs your email.',
  builderLegend: 'Should we tell the team that makes this product?',
  builderHint:
    'With your OK, we send them a private note: the problem, why it happens and how to fix it. What they change is up to them.',
  recommended: ' (recommended)',
  needsEmail: 'Needs your email.',
  creditLegend: 'Credit for your find',
  creditHint:
    'If your report helps us document a condition, we can name you on its public page as the person who found it. Your name never appears next to your story or the tools you use. You can take it back anytime.',
  creditNameHandle: 'Name or handle to show (required)',
  creditNameFull: 'Full name to show (required)',
  creditLinkLabel: 'Link (optional)',
  creditLinkHint: 'Like your website or a profile page. It starts with https://',

  sendSummary: (parts: readonly string[]) => `We get ${joinWords(parts)}.`,
  sendParts: {
    story: 'your words',
    where: 'the page address',
    setup: 'your device and tools',
    recording: (length: string) => `a ${length} recording`,
    pictures: (count: number) => (count === 1 ? '1 picture' : `${count} pictures`),
    name: 'your name',
    email: 'your email',
  },
  sendBuilder: {
    private: "We tell the product's team privately, without your name.",
    contact: "We tell the product's team, and they can contact you.",
    none: "We don't tell the product's team.",
  } satisfies Record<BuilderChoice, string>,
  send: 'Send request',
  sending: 'Sending…',
  keepOpen: "Keep this open until it's sent.",
  saidSending: 'Sending your request.',
  uploading: (percent: number) => `Sending the recording: ${percent}%`,
  privacySummary: 'Your privacy',
  discard: 'Delete this request',
  discardQuestion: 'Delete what you wrote, the recording and the pictures?',
  discardYes: 'Yes, delete',
  discardNo: 'Keep it',

  errorSummaryOne: 'One answer needs a look',
  errorSummaryMany: (count: number) => `${count} answers need a look`,
  errorPrefix: 'Error: ',

  sentHeading: 'Thank you. We got your request.',
  sentCase: 'Your case number is',
  replySent: (email: string) =>
    `We emailed it${email ? ` to ${email}` : ''}. Reply to that email anytime to add details or pictures. Not in your inbox? Check your spam folder.`,
  replyFailed: "We couldn't email you a confirmation this time, but your request reached us. Keep your case number.",
  replyNone: (officeHours: string) =>
    `Keep your case number: write it down or take a photo of it. Without an email, we can help you in person at office hours: ${officeHours}`,
  sentPerson: 'A real person reads every request.',
  done: 'Done',
  interrupted:
    'This closed while your request was sending, so it may have reached us. If you gave your email, check for our reply before you send it again.',

  failTooFastHeading: 'Please send that again',
  failTooFast: "That went through very quickly, so we check it's a person. Check your answers, then press Send request again.",
  failRateHeading: 'Please wait a few minutes',
  failRate: (email: string) =>
    `Several requests came from your connection in the last few minutes. Your answers are still here. Wait a few minutes and try again, or email ${email}.`,
  failTooLargeHeading: 'That request is too big to send',
  failTooLarge: (limit: string) =>
    `Pictures can be up to ${limit} in all. Remove one and try again. You can send it later by replying to your confirmation email.`,
  failHeading: "Your request didn't send",
  failNetwork: "We couldn't reach our website. Check your connection.",
  failOurSide: 'Something went wrong on our side.',
  failStillHere: (email: string) =>
    `Your answers are still here. You can try again, or send the same request by email to ${email}. Attach any pictures to that email yourself.`,
  emailInstead: 'Write the email',
  copyAnswers: 'Copy your answers',
  saidCopied: 'Copied. Paste them into an email to us.',
  uploadFailHeading: "The recording didn't send",
  uploadFail: 'Your answers and the recording are still here. Try again, or send your request without the recording.',
  uploadTooLarge: 'The recording is too big to send. Trim it shorter and try again, or send your request without it.',
  retry: 'Try again',
  sendWithoutRecording: 'Send without the recording',

  // The bar on the page while it is recorded, and after.
  barLabel: 'Recording for your help request',
  barText: 'Recording for your help request',
  barPaused: 'Paused while the page loads',
  barStop: 'Stop recording',
  saidBarStarted: (shortcut: string) =>
    `Recording this tab for your help request. Text boxes are blurred. To stop, use the Stop recording button at the end of the page${shortcut ? ` or press ${shortcut}` : ''}.`,
  saidTimeLeft: (seconds: number) => `${seconds} seconds of recording left.`,
  barSaved: (product: string) =>
    `Your recording is saved. To check it and send it, press the ${product} button in the toolbar.`,
  barSavedLabel: 'Your help request',
  barClose: 'Close',
} as const;

/** "a", "a and b", "a, b and c". */
function joinWords(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
