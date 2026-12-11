/**
 * Rules for "Show us where it hurts": where help requests go, the choices the
 * form offers (they must match the intake API), limits, and how recordings are
 * made. Kept apart from the detector rules so the small content script that
 * blurs fields loads only what it needs.
 */
import type { EncoderSettings } from '@/capture/encoder';
import { RuleReader } from './schema';

import helpJson from './help.json';
import recordingJson from './recording.json';

export interface Choice {
  /** The value the intake API takes. */
  readonly id: string;
  readonly label: string;
}

export interface HelpLimits {
  readonly story: number;
  readonly where: number;
  readonly setup: number;
  readonly callPlatform: number;
  readonly meetNeeds: number;
  readonly name: number;
  readonly email: number;
  readonly creditName: number;
  readonly creditLink: number;
}

export interface HelpRules {
  /** The organization's name, as requesters see it. */
  readonly practice: string;
  readonly site: string;
  /** Where requesters can write instead. */
  readonly email: string;
  readonly intake: {
    readonly endpoint: string;
    /** Asked for a one-time upload address before a recording is sent. */
    readonly uploadEndpoint: string;
    /** Hosts an upload address may point to. Anything else is refused. */
    readonly uploadHosts: readonly string[];
    readonly channel: string;
    readonly timeoutSeconds: number;
    readonly uploadTimeoutSeconds: number;
  };
  readonly officeHours: string;
  /** Option A of the privacy note, shown above the Send button. */
  readonly privacyNote: string;
  readonly symptoms: readonly Choice[];
  readonly builderChoices: readonly Choice[];
  readonly creditChoices: readonly Choice[];
  readonly limits: HelpLimits;
  readonly pictures: {
    readonly max: number;
    readonly maxBytes: number;
    /** JPEG quality, 1 to 100. */
    readonly quality: number;
    readonly maxWidth: number;
    readonly maxHeight: number;
  };
}

export interface BlurRules {
  /** A CSS length; the blur grows with the field's text size. */
  readonly radius: string;
  /** Never blur less than this, however small the text. */
  readonly minRadiusPx: number;
  /** Fields whose contents are blurred while a tab is recorded or pictured. */
  readonly fields: readonly string[];
}

export interface RecordingRules extends EncoderSettings {
  /** Say how much time is left when this many seconds remain. */
  readonly warnSecondsLeft: number;
  /** While a new page loads the recording pauses; it goes on after this long even if the page never says it is ready. */
  readonly resumeAfterSeconds: number;
  readonly blur: BlurRules;
}

/** The intake API's values, in the order the form shows them. */
const BUILDER_IDS = ['private', 'contact', 'none'] as const;
const CREDIT_IDS = ['none', 'handle', 'full'] as const;
const OTHER_SYMPTOM = 'something-else';

let helpCache: HelpRules | undefined;
let recordingCache: RecordingRules | undefined;

export function loadHelpRules(): HelpRules {
  helpCache ??= compileHelp(helpJson);
  return helpCache;
}

export function loadRecordingRules(): RecordingRules {
  recordingCache ??= compileRecording(recordingJson);
  return recordingCache;
}

/** An https address. Anything else is refused: help requests carry personal details. */
function httpsUrl(r: RuleReader, key: string): string {
  const value = r.str(key);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return r.fail(key, 'must be a web address');
  }
  if (url.protocol !== 'https:') r.fail(key, 'must start with https://');
  return value;
}

function choices(r: RuleReader, key: string, ids?: readonly string[]): Choice[] {
  const list = r.objList(key).map((item) => ({ id: item.str('id'), label: item.str('label') }));
  const seen = new Set<string>();
  list.forEach((choice, index) => {
    if (seen.has(choice.id)) r.fail(`${key}[${index}].id`, `repeats "${choice.id}"`);
    seen.add(choice.id);
  });
  if (ids && (list.length !== ids.length || list.some((choice, index) => choice.id !== ids[index]))) {
    r.fail(key, `must list exactly ${ids.join(', ')}, in that order (the intake API takes these values)`);
  }
  return list;
}

export function compileHelp(raw: unknown): HelpRules {
  const r = new RuleReader('help.json', raw);
  const intake = r.obj('intake');
  const limits = r.obj('limits');
  const pictures = r.obj('pictures');
  const symptoms = choices(r, 'symptoms');
  if (symptoms[symptoms.length - 1]?.id !== OTHER_SYMPTOM) r.fail('symptoms', `must end with "${OTHER_SYMPTOM}"`);
  const limit = (key: keyof HelpLimits) => limits.num(key, { min: 1 });
  return {
    practice: r.str('practice'),
    site: httpsUrl(r, 'site'),
    email: r.str('email'),
    intake: {
      endpoint: httpsUrl(intake, 'endpoint'),
      uploadEndpoint: httpsUrl(intake, 'uploadEndpoint'),
      uploadHosts: intake.strList('uploadHosts'),
      channel: intake.str('channel'),
      timeoutSeconds: intake.num('timeoutSeconds', { min: 1 }),
      uploadTimeoutSeconds: intake.num('uploadTimeoutSeconds', { min: 1 }),
    },
    officeHours: r.str('officeHours'),
    privacyNote: r.str('privacyNote'),
    symptoms,
    builderChoices: choices(r, 'builderChoices', BUILDER_IDS),
    creditChoices: choices(r, 'creditChoices', CREDIT_IDS),
    limits: {
      story: limit('story'),
      where: limit('where'),
      setup: limit('setup'),
      callPlatform: limit('callPlatform'),
      meetNeeds: limit('meetNeeds'),
      name: limit('name'),
      email: limit('email'),
      creditName: limit('creditName'),
      creditLink: limit('creditLink'),
    },
    pictures: {
      max: pictures.num('max', { min: 0 }),
      maxBytes: pictures.num('maxBytes', { min: 1 }),
      quality: pictures.num('quality', { min: 1, max: 100 }),
      maxWidth: pictures.num('maxWidth', { min: 16 }),
      maxHeight: pictures.num('maxHeight', { min: 16 }),
    },
  };
}

export function compileRecording(raw: unknown): RecordingRules {
  const r = new RuleReader('recording.json', raw);
  const codecs = r.strList('codecs');
  codecs.forEach((codec, index) => {
    if (codec !== 'vp8' && !/^vp09\.\d\d\.\d\d\.\d\d/.test(codec)) {
      r.fail(`codecs[${index}]`, 'must be "vp8" or a VP9 codec string like "vp09.00.40.08"');
    }
  });
  return {
    maxSeconds: r.num('maxSeconds', { min: 1, max: 3600 }),
    maxBytes: r.num('maxBytes', { min: 1 }),
    maxWidth: r.num('maxWidth', { min: 16 }),
    maxHeight: r.num('maxHeight', { min: 16 }),
    frameRate: r.num('frameRate', { min: 1, max: 60 }),
    keyFrameSeconds: r.num('keyFrameSeconds', { min: 0.1, max: 10 }),
    bitrate: r.num('bitrate', { min: 10_000 }),
    codecs,
    warnSecondsLeft: r.num('warnSecondsLeft', { min: 0 }),
    resumeAfterSeconds: r.num('resumeAfterSeconds', { min: 0.1 }),
    blur: compileBlur(r.obj('blur')),
  };
}

function compileBlur(r: RuleReader): BlurRules {
  const radius = r.str('radius');
  if (!/^\d+(\.\d+)?(px|em|rem)$/.test(radius)) r.fail('radius', 'must be a length like "0.45em" or "6px"');
  return {
    radius,
    minRadiusPx: r.num('minRadiusPx', { min: 1, max: 50 }),
    fields: r.selectorList('fields'),
  };
}
