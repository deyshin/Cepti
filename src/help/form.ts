/**
 * The answers on the help page, cleaned and checked the way the intake API
 * checks them, so the requester sees a problem before sending instead of after.
 * The API checks everything again; this only saves a round trip.
 *
 * Mirrors `lib/intake/schema.ts` in the a11ypract.org site, "In your own words"
 * mode: one story, with the page, symptoms and setup as its details.
 */
import type { HelpLimits } from '@/rules/help';

export type MeetChoice = 'none' | 'office-hours' | 'call';
export type BuilderChoice = 'private' | 'contact' | 'none';
export type CreditChoice = 'none' | 'handle' | 'full';

export interface HelpAnswers {
  story: string;
  /** Where it happened: the page, prefilled, editable. */
  where: string;
  symptoms: string[];
  /** Device, browser and tools: prefilled with the browser, editable. */
  setup: string;
  urgent: boolean;
  meet: MeetChoice;
  callPlatform: string;
  meetNeeds: string;
  name: string;
  email: string;
  follow: boolean;
  builder: BuilderChoice;
  credit: CreditChoice;
  creditName: string;
  creditLink: string;
}

/** Problems with the answers, by the id of the field that has them, in form order. */
export type FieldErrors = Record<string, string>;

// Control characters (but not tab or newline) and the bidirectional overrides
// that can make text display in a different order than it reads.
const UNSAFE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F‪-‮⁦-⁩]/g;

/** Multi-line text: normalized newlines, no control characters, trimmed. */
export function cleanText(value: string): string {
  return value.normalize('NFC').replace(/\r\n?/g, '\n').replace(UNSAFE_CHARS, '').trim();
}

/** Single-line text: like cleanText, with line breaks and tabs turned into spaces. */
export function cleanLine(value: string): string {
  return cleanText(value).replace(/\s+/g, ' ');
}

/** The answers as they will be sent: cleaned, and with fields that do not apply emptied. */
export function cleanAnswers(raw: HelpAnswers): HelpAnswers {
  const email = cleanLine(raw.email);
  return {
    story: cleanText(raw.story),
    where: cleanText(raw.where),
    symptoms: [...raw.symptoms],
    setup: cleanText(raw.setup),
    urgent: raw.urgent,
    meet: raw.meet,
    callPlatform: raw.meet === 'call' ? cleanLine(raw.callPlatform) : '',
    meetNeeds: raw.meet === 'none' ? '' : cleanText(raw.meetNeeds),
    name: cleanLine(raw.name),
    email,
    // Updates go by email, so there are none without one.
    follow: raw.follow && email !== '',
    builder: raw.builder,
    credit: raw.credit,
    creditName: raw.credit === 'none' ? '' : cleanLine(raw.creditName),
    creditLink: raw.credit === 'full' ? cleanLine(raw.creditLink) : '',
  };
}

// Letters, digits and common symbols before the @; a domain with at least one
// dot after it. As strict as the intake API: no spaces, quotes or commas.
const EMAIL =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function isEmail(value: string, limit: number): boolean {
  return value.length <= limit && EMAIL.test(value);
}

export function isWebLink(value: string, limit: number): boolean {
  if (value.length > limit) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname.includes('.') && !url.username && !url.password;
  } catch {
    return false;
  }
}

const tooLong = (limit: number) => `Keep this under ${limit.toLocaleString('en-US')} characters`;

/** Problems with cleaned answers, in the order the fields appear. Same wording as the web form. */
export function validateAnswers(answers: HelpAnswers, limits: HelpLimits): FieldErrors {
  const errors: FieldErrors = {};
  const checkLength = (key: string, value: string, limit: number) => {
    if (value.length > limit && !errors[key]) errors[key] = tooLong(limit);
  };

  if (!answers.story) errors.story = 'Tell us what happened';
  checkLength('story', answers.story, limits.story);
  checkLength('where', answers.where, limits.where);
  checkLength('setup', answers.setup, limits.setup);
  checkLength('callPlatform', answers.callPlatform, limits.callPlatform);
  checkLength('meetNeeds', answers.meetNeeds, limits.meetNeeds);
  checkLength('name', answers.name, limits.name);

  if (answers.email && !isEmail(answers.email, limits.email)) {
    errors.email = 'Enter an email address like name@example.org, or leave it blank';
  } else if (!answers.email && answers.meet === 'call') {
    errors.email = 'Enter your email address, so we can set up the call';
  } else if (!answers.email && answers.builder === 'contact') {
    errors.email = 'Enter your email address, so the team can contact you, or choose another answer about telling the team';
  }

  if (answers.credit !== 'none') {
    if (!answers.creditName) {
      errors.creditName = answers.credit === 'full' ? 'Enter the full name to show' : 'Enter the name or handle to show';
    }
    checkLength('creditName', answers.creditName, limits.creditName);
  }
  if (answers.credit === 'full' && answers.creditLink && !isWebLink(answers.creditLink, limits.creditLink)) {
    errors.creditLink = 'Enter a web address that starts with https://, or leave it blank';
  }
  return errors;
}

/** The intake API names some fields differently: map its error keys to this form's field ids. */
export function fieldForServerError(key: string): string {
  switch (key) {
    case 'p1-where':
      return 'where';
    case 'p1-setup':
      return 'setup';
    case 'files':
      return 'pictures';
    default:
      return key;
  }
}
