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
  popupRecording: 'This page is being recorded for your help request.',
  popupRecordingElsewhere: 'Another tab is being recorded for your help request.',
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
          'It can take a picture of a tab or record it only when you ask, and only after you pressed its toolbar button on that tab. While it does, text boxes on that page are blurred. A recording stays in memory until you send it or delete it.',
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
  optionsReportsHelp: 'Reports you saved with “Report this page” stay in this browser until you delete each one.',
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
 * Text of "Show us where it hurts": the help page, the recording bar on the
 * page, and the popup. Requests go to an accessibility practice, so the words
 * follow its voice: requesters, never patients; tools and tasks, never a
 * diagnosis; no promise that "urgent" is faster.
 */
export const HELP_STRINGS = {
  documentTitle: (practice: string) => `Show us where it hurts: a help request to ${practice}`,
  title: 'Show us where it hurts',
  intro: (practice: string) =>
    `Tell ${practice} what went wrong on a website. A real person reads every request and replies by email.`,
  fromPage: 'You came from:',
  noPage: 'No page is linked to this request. You can still tell us about it.',
  requiredNote: 'Questions marked (required) need an answer. Everything else is optional.',

  whatHeading: 'What happened',
  storyLabel: 'Tell us what happened (required)',
  storyHint: 'As much or as little as you like. Typing and dictation both work. More than one problem? Put each one here.',
  whereLabel: 'Where it happened (optional)',
  whereHint: 'The page you came from, without anything after a ? or #. Change it if the problem was somewhere else.',
  symptomsLegend: 'Which of these sounds like it? (optional)',
  symptomsHint: 'Pick any that fit, or none.',
  setupLabel: 'Your device, browser and tools (optional)',
  setupHint: 'Like a screen reader, zoom or voice control, and the settings you use. We filled in your browser; change anything.',
  urgentLegend: 'Is it urgent?',
  urgentHint: "Telling us helps us understand what's at stake.",
  urgentLabel: 'It blocks health care, money, housing, benefits or safety',
  urgentDanger: 'If you are in danger, call 911 or your local emergency number.',

  showHeading: 'Show us (optional)',
  showIntro: 'A recording or a picture helps us see what you saw. Both stay on this computer until you press Send request.',
  recordHeading: 'Record the page',
  recordHint: (minutes: number) =>
    `Records the page's tab only: what it shows, with no sound, for up to ${minutes} minutes. Text boxes on the page are blurred while it records, for you too.`,
  recordSpeech: "Screen reader speech isn't recorded. If what it said matters, tell us above.",
  recordStart: 'Start recording',
  recordStop: 'Stop recording',
  recordStarting: 'Starting the recording…',
  recordGoing: (shortcut: string) =>
    `Recording. The page is open in its tab: show us the problem there. When you're done, press Stop recording at the bottom of the page${shortcut ? `, or press ${shortcut}` : ''}.`,
  recordNoPermission: (product: string) =>
    `To record, go to the page, press the ${product} button in your browser's toolbar, and choose Show us where it hurts. You'll come back here. Then press Start recording again.`,
  pictureNoPermission: (product: string) =>
    `To take a picture, go to the page, press the ${product} button in your browser's toolbar, and choose Show us where it hurts. You'll come back here. Then press Take a picture of the page again.`,
  recordBusy: 'Another recording or picture is in progress. Finish it first.',
  recordUnsupported: "This browser can't record pages. You can take a picture instead.",
  recordTabGone: (product: string) =>
    `The page's tab is closed. Open the page again and press the ${product} button there, then choose Show us where it hurts.`,
  recordFailed: "The recording didn't start. Try again, or take a picture instead.",
  recordLost: "The recording was lost before it reached this page. Please record it again.",
  recordStopped: {
    asked: 'Recording stopped.',
    time: (minutes: number) => `Recording stopped at the ${minutes}-minute limit.`,
    size: 'Recording stopped: it reached the size limit.',
    'tab-closed': "Recording stopped because the page's tab closed.",
    ended: 'Recording stopped: the page could no longer be recorded.',
    error: 'Recording stopped because of a problem. What was recorded so far is below.',
  },
  recordReplaceNote: 'Starting a new recording deletes this one.',
  previewHeading: 'Check your recording',
  previewHint:
    'Watch it before you send it. It shows everything on the page except text boxes, which are blurred. Trim it to the part that shows the problem.',
  previewLabel: 'Your recording',
  trimLegend: 'Trim',
  trimStart: 'Start at',
  trimEnd: 'End at',
  trimSummary: (start: string, end: string, length: string) => `Sends ${length}: from ${start} to ${end}.`,
  trimSnapNote: (asked: string, actual: string) => `Starts at ${actual}, the nearest point before ${asked} it can start from.`,
  recordingSize: (size: string) => `About ${size}.`,
  deleteRecording: 'Delete recording',
  saidRecordingDeleted: 'Recording deleted.',
  saidRecordingReady: 'Your recording is ready to check.',

  picturesHeading: 'Pictures',
  picturesHint: (max: number, size: string) =>
    `Up to ${max} pictures, ${size} in all. A picture of the page shows it as it is now, with its text boxes blurred. Please keep passwords, account numbers and medical details out of pictures you add. We never publish your pictures or recordings.`,
  preparingPictures: (count: number) => (count === 1 ? 'Getting 1 picture ready…' : `Getting ${count} pictures ready…`),
  takePicture: 'Take a picture of the page',
  takingPicture: 'Taking a picture…',
  addPictures: 'Add pictures from your computer',
  pictureAlt: (n: number) => `Picture ${n}`,
  pictureOfPage: (n: number) => `Picture ${n}, of the page`,
  removePicture: (n: number) => `Remove picture ${n}`,
  saidPictureAdded: (n: number) => `Picture ${n} added.`,
  saidPictureRemoved: (n: number, left: number) =>
    `Picture ${n} removed. ${left === 1 ? '1 picture' : `${left} pictures`} left.`,
  pictureFailed: "The picture couldn't be taken. Try again.",
  tooManyPictures: (max: number) => `Send up to ${max} pictures at a time. You can reply to your confirmation email with more.`,
  picturesTooBig: (total: string, limit: string) =>
    `Your pictures add up to ${total}, and the limit is ${limit}. Leave one out, and send it later by replying to your confirmation email.`,
  notAPicture: (name: string) => `${name} isn't a picture. Add a JPEG, PNG, GIF, WebP or HEIC picture.`,

  meetLegend: 'Would you like to meet?',
  meetHint: 'Some problems are easier to show than to tell.',
  meetNone: 'No need',
  meetOfficeHours: 'At office hours',
  meetCall: 'By video or phone call',
  meetCallHint: "We'll set it up by email.",
  callPlatformLabel: 'Which works best for you? (optional)',
  callPlatformHint: 'Zoom, Google Meet, FaceTime, a phone call, or another one that works well with your tools.',
  meetNeedsLabel: 'Anything that helps us meet with you? (optional)',
  meetNeedsHint: 'Like captions, an interpreter, large print or extra time.',

  reachHeading: 'How we can reach you',
  nameLabel: 'Your name (optional)',
  nameHint: "Or what you'd like us to call you.",
  emailLabel: 'Email (optional)',
  emailHint:
    "We'll send your case number and our reply here. No email? That's fine. We can help you in person at office hours, and we won't send updates.",
  followLabel: 'Email me updates about the conditions my report helps document',
  followHint: 'A condition is a pattern we see in many apps and sites. Unsubscribe anytime. Needs your email.',

  afterHeading: 'After we look at it',
  builderLegend: 'Should we tell the team that makes this product?',
  builderHint:
    'With your OK, we send the team a private note: the problem, why it happens and how to fix it. What gets fixed is up to the team.',
  recommended: ' (recommended)',
  needsEmail: 'Needs your email.',
  creditLegend: 'Credit for your find',
  creditHint:
    'If your report helps us document a condition, we can name you on its public page as the person who found it. Your name never appears next to your story or the tools you use. You can take it back anytime.',
  creditNameHandle: 'Name or handle to show (required)',
  creditNameFull: 'Full name to show (required)',
  creditLinkLabel: 'Link (optional)',
  creditLinkHint: 'Like your website or a profile page. It starts with https://',

  sendHeading: 'Check and send',
  sendList: (practice: string) => `When you press Send request, ${practice} gets:`,
  sendItems: {
    story: 'What you wrote',
    where: (where: string) => `Where it happened: ${where}`,
    symptoms: (count: number) => (count === 1 ? '1 symptom you picked' : `${count} symptoms you picked`),
    setup: 'Your device, browser and tools',
    recording: (length: string) => `Your recording (${length})`,
    pictures: (count: number) => (count === 1 ? '1 picture' : `${count} pictures`),
    name: 'Your name',
    email: 'Your email address',
    choices: 'Your answers about meeting, telling the team and credit',
  },
  privacyLead: 'Your privacy.',
  send: 'Send request',
  sending: 'Sending…',
  saidSending: 'Sending your request.',
  uploading: (percent: number) => `Sending the recording: ${percent}%`,

  errorSummaryOne: 'One answer needs a look',
  errorSummaryMany: (count: number) => `${count} answers need a look`,
  errorPrefix: 'Error: ',

  sentHeading: 'Thank you. We got your request.',
  sentCase: 'Your case number is',
  replySent: (email: string) =>
    `We emailed your case number${email ? ` to ${email}` : ''}. Reply to that email anytime to add details or a picture. Not in your inbox? Check your spam folder. A real person reads every request and will reply by email.`,
  replyFailed:
    "We couldn't email you a confirmation this time, but your request reached us. Keep your case number. A real person reads every request and will reply by email.",
  replyNone: (officeHours: string) =>
    `Keep your case number: write it down or take a photo of this screen. A real person reads every request. Without an email, we'll help you in person at office hours: ${officeHours}`,
  closeTab: 'You can close this tab.',

  failTooFastHeading: 'Please send that again',
  failTooFast: "That went through very quickly, so we check it's a person. Check your answers, then press Send request again.",
  failRateHeading: 'Please wait a few minutes',
  failRate: (email: string) =>
    `Several requests came from your connection in the last few minutes. Your answers are still here. Wait a few minutes and try again, or email ${email}.`,
  failTooLargeHeading: 'That request is too big to send',
  failTooLarge: (limit: string) =>
    `Pictures can be up to ${limit} in all. Leave one out and try again. You can send it later by replying to your confirmation email.`,
  failHeading: "Your request didn't send",
  failNetwork: "We couldn't reach our website. Check your connection.",
  failOurSide: 'Something went wrong on our side.',
  failStillHere: (email: string) =>
    `Your answers are still here. You can try again, or send the same request by email to ${email}. Attach any pictures to that email yourself.`,
  emailInstead: 'Write the email',
  copyAnswers: 'Copy your answers',
  saidCopied: 'Copied. Paste your answers into an email to us.',
  uploadFailHeading: "The recording didn't send",
  uploadFail: 'Your answers and the recording are still here. Try again, or send your request without the recording.',
  uploadTooLarge: 'The recording is too big to send. Trim it shorter and try again, or send your request without it.',
  retry: 'Try again',
  sendWithoutRecording: 'Send without the recording',

  leaveWarning: 'Leave this page? Your help request has not been sent.',

  // The bar on the page while it is recorded.
  barLabel: 'Recording for your help request',
  barText: 'Recording for your help request',
  barPaused: 'Paused while the page loads',
  barStop: 'Stop recording',
  saidBarStarted: (shortcut: string) =>
    `Recording this tab for your help request. Text boxes are blurred. To stop, use the Stop recording button at the end of the page${shortcut ? ` or press ${shortcut}` : ''}.`,
  saidTimeLeft: (seconds: number) => `${seconds} seconds of recording left.`,
} as const;
