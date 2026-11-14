/**
 * Pure helpers for reading hostnames. No DOM, no network.
 * Used by the lookalike detector and by the rules loader (which prepares the
 * list of well-known names once, at load).
 */

export interface HostParts {
  /** The registrable name: "paypa1" in "login.paypa1.com". */
  label: string;
  /** The public ending: "com", or "co.uk". */
  tld: string;
  /** label + "." + tld. */
  domain: string;
}

/**
 * Splits a hostname into its registrable label and ending.
 * Returns null for IP addresses and single-word hosts ("localhost").
 *
 * `multiPartSuffixes` lists endings that take two labels ("co.uk"). It is a
 * short list from the rule files, not the full Public Suffix List.
 */
export function splitHostname(hostname: string, multiPartSuffixes: ReadonlySet<string>): HostParts | null {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === '' || host.includes(':') || /^[\d.]+$/.test(host)) return null;
  const labels = host.split('.');
  if (labels.length < 2 || labels.some((part) => part === '')) return null;

  const lastTwo = labels.slice(-2).join('.');
  const suffixLength = labels.length >= 3 && multiPartSuffixes.has(lastTwo) ? 2 : 1;
  const label = labels[labels.length - suffixLength - 1];
  if (!label) return null;
  const tld = labels.slice(-suffixLength).join('.');
  return { label, tld, domain: `${label}.${tld}` };
}

/** Replaces look-alike letters from other alphabets with the Latin letters they imitate. */
export function foldUnicode(label: string, confusables: ReadonlyMap<string, string>): string {
  let out = '';
  for (const char of label.normalize('NFKD').replace(/[̀-ͯ]/g, '')) {
    out += confusables.get(char) ?? char;
  }
  return out.toLowerCase();
}

/** Collapses ASCII look-alikes ("rn" → "m", "0" → "o", "1" → "l") so imitations compare equal. */
export function asciiSkeleton(label: string, pairs: readonly (readonly [string, string])[]): string {
  let out = label;
  for (const [from, to] of pairs) out = out.split(from).join(to);
  return out;
}
