/**
 * A short, editable description of the requester's browser and system, like
 * "Google Chrome 143 on Windows", to start the "device, browser and tools"
 * answer. It comes from what the browser tells every website anyway. The
 * requester sees it in the form and can change or delete it before sending.
 */

interface UserAgentData {
  readonly brands?: readonly { brand: string; version: string }[];
  readonly platform?: string;
}

/** Brands browsers report that are not browser names. */
const NOT_A_NAME = /not.?a.?brand|chromium/i;

export function describeBrowser(nav: { userAgent: string; userAgentData?: UserAgentData }): string {
  const data = nav.userAgentData;
  const brands = data?.brands ?? [];
  const named = brands.find((b) => !NOT_A_NAME.test(b.brand)) ?? brands.find((b) => /chromium/i.test(b.brand));
  const browser = named ? `${named.brand} ${named.version}` : browserFromAgent(nav.userAgent);
  const system = data?.platform ? platformName(data.platform) : systemFromAgent(nav.userAgent);
  if (browser && system) return `${browser} on ${system}`;
  return browser || system || '';
}

function platformName(platform: string): string {
  return platform === 'Chrome OS' ? 'ChromeOS' : platform;
}

function browserFromAgent(agent: string): string {
  const patterns: [RegExp, string][] = [
    [/Edg\/(\d+)/, 'Microsoft Edge'],
    [/OPR\/(\d+)/, 'Opera'],
    [/Firefox\/(\d+)/, 'Firefox'],
    [/Chrome\/(\d+)/, 'Chrome'],
    [/Version\/(\d+)[\d.]* Safari\//, 'Safari'],
  ];
  for (const [pattern, name] of patterns) {
    const match = pattern.exec(agent);
    if (match) return `${name} ${match[1]}`;
  }
  return '';
}

function systemFromAgent(agent: string): string {
  if (/Windows/.test(agent)) return 'Windows';
  if (/CrOS/.test(agent)) return 'ChromeOS';
  if (/Android/.test(agent)) return 'Android';
  if (/iPhone|iPad/.test(agent)) return 'iOS';
  if (/Mac OS X/.test(agent)) return 'macOS';
  if (/Linux/.test(agent)) return 'Linux';
  return '';
}
