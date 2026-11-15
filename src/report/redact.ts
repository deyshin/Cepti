import type { ReportRules } from '@/rules';

/**
 * Redaction for reports. Two modes:
 *  - `maskText` (the default): every letter becomes "x" and every digit "0".
 *    Length, spacing and punctuation survive, so the shape of the text can be
 *    rebuilt, but none of the words.
 *  - `scrubText` (when the user chooses to include words): the words stay, and
 *    emails, card numbers and phone numbers are replaced.
 */
export function maskText(text: string): string {
  return text.replace(/\p{L}/gu, 'x').replace(/\p{N}/gu, '0');
}

export function scrubText(text: string, rules: ReportRules): string {
  let out = text;
  for (const rule of rules.scrub) out = out.replace(rule.pattern, rule.with);
  return out;
}

/** Words for a report: masked, or kept and scrubbed. Always trimmed to a limit. */
export function words(text: string, unmask: boolean, rules: ReportRules): string {
  const trimmed = text.replace(/\s+/g, ' ').trim().slice(0, rules.maxTextLength);
  return unmask ? scrubText(trimmed, rules) : maskText(trimmed);
}

/** A page address without its query string or fragment. */
export function addressOf(doc: Document): string {
  const location = doc.location;
  return location ? `${location.origin}${location.pathname}` : '';
}
