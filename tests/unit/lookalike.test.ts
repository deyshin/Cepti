import { afterEach, describe, expect, it, vi } from 'vitest';
import { Controller } from '@/content/controller';
import { DefaultDetectorEnv } from '@/detectors/env';
import { analyzeHostname, createLookalikeDetector } from '@/detectors/lookalike';
import { asciiSkeleton, foldUnicode, splitHostname } from '@/lib/hostname';
import { OVERLAY_TAG } from '@/lib/ns';
import { decodeLabel, decodePunycode } from '@/lib/punycode';
import { defaultSettings, withHost, type Settings } from '@/lib/settings';
import { editDistance } from '@/lib/similarity';
import { bundledRawRules, compileRules, loadRules } from '@/rules';
import { loadFixture, removeAllFixtures } from './helpers/fixture';

const rules = loadRules().lookalike;
const controllers: Controller[] = [];

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.stop();
  removeAllFixtures();
});

describe('punycode', () => {
  it.each([
    ['pypal-4ve', 'pаypal'],
    ['ggle-55da', 'gооgle'],
    ['mnchen-3ya', 'münchen'],
    ['paypa-o7a', 'paypał'],
    ['l-7sba6dbr', 'раураl'],
  ])('decodes "%s"', (encoded, decoded) => {
    expect(decodePunycode(encoded)).toBe(decoded);
  });

  it('returns null for input that is not Punycode', () => {
    expect(decodePunycode('abc-!!!')).toBeNull();
    expect(decodePunycode('-')).toBeNull();
  });

  it('decodes labels and leaves plain ones alone', () => {
    expect(decodeLabel('XN--PYPAL-4VE')).toBe('pаypal');
    expect(decodeLabel('paypal')).toBe('paypal');
    expect(decodeLabel('xn--!!!')).toBe('xn--!!!');
  });
});

describe('edit distance', () => {
  it.each([
    ['paypal', 'paypal', 0],
    ['paypall', 'paypal', 1],
    ['paypl', 'paypal', 1],
    ['paypol', 'paypal', 1],
    ['mircosoft', 'microsoft', 1], // one swap
    ['micorsfot', 'microsoft', 2],
    ['kitten', 'sitting', 3],
    ['', 'abc', 3],
  ])('"%s" → "%s" is %i', (a, b, distance) => {
    expect(editDistance(a, b)).toBe(distance);
    expect(editDistance(b, a)).toBe(distance);
  });

  it('gives up early once the limit is passed', () => {
    expect(editDistance('aaaaaaaaaa', 'bbbbbbbbbb', 2)).toBe(3);
    expect(editDistance('short', 'muchlongerword', 2)).toBe(3);
  });
});

describe('reading hostnames', () => {
  const suffixes = rules.multiPartSuffixes;
  it.each([
    ['paypal.com', 'paypal', 'com'],
    ['www.login.PayPal.com.', 'paypal', 'com'],
    ['shop.example.co.uk', 'example', 'co.uk'],
    ['co.uk', 'co', 'uk'],
  ])('splits "%s"', (host, label, tld) => {
    expect(splitHostname(host, suffixes)).toEqual({ label, tld, domain: `${label}.${tld}` });
  });

  it.each(['localhost', '127.0.0.1', '[::1]', '', 'bad..host'])('has nothing to say about "%s"', (host) => {
    expect(splitHostname(host, suffixes)).toBeNull();
  });

  it('collapses ASCII look-alikes and folds look-alike letters', () => {
    const skeleton = (label: string) => asciiSkeleton(label, rules.asciiConfusables);
    expect(skeleton('paypa1')).toBe(skeleton('paypal'));
    expect(skeleton('rnicrosoft')).toBe(skeleton('microsoft'));
    expect(skeleton('g00gle')).toBe(skeleton('google'));
    expect(skeleton('pay-pal')).toBe(skeleton('paypal'));
    expect(skeleton('vvalmart')).toBe(skeleton('walmart'));
    expect(foldUnicode('pаypаl', rules.unicodeConfusables)).toBe('paypal');
    expect(foldUnicode('ɡοοgle', rules.unicodeConfusables)).toBe('google');
    expect(foldUnicode('münchen', rules.unicodeConfusables)).toBe('munchen');
  });
});

describe('judging a hostname', () => {
  it.each([
    ['paypa1.com', 'paypal.com'],
    ['www.paypa1.com', 'paypal.com'],
    ['secure.login.paypa1.com', 'paypal.com'],
    ['rnicrosoft.com', 'microsoft.com'],
    ['g00gle.com', 'google.com'],
    ['arnazon.com', 'amazon.com'],
    ['pay-pal.com', 'paypal.com'],
    ['faceb00k.com', 'facebook.com'],
    ['wellsfarg0.com', 'wellsfargo.com'],
    ['paypa1.co.uk', 'paypal.com'],
  ])('flags %s as a confusable copy of %s', (host, brand) => {
    expect(analyzeHostname(host, rules)).toMatchObject({ kind: 'confusable', brand });
  });

  it.each([
    ['xn--pypal-4ve.com', 'paypal.com'],
    ['xn--ggle-55da.com', 'google.com'],
    ['xn--pple-43d.com', 'apple.com'],
    ['xn--microsft-sbh.com', 'microsoft.com'],
    ['xn--paypa-o7a.com', 'paypal.com'],
    ['login.xn--pypal-4ve.com', 'paypal.com'],
  ])('flags %s as a homograph of %s', (host, brand) => {
    expect(analyzeHostname(host, rules)).toMatchObject({ kind: 'homograph', brand });
  });

  it.each([
    ['paypall.com', 'paypal.com'],
    ['gooogle.com', 'google.com'],
    ['mircosoft.com', 'microsoft.com'],
    ['faceboook.com', 'facebook.com'],
    ['netflx.com', 'netflix.com'],
    ['bankofamerca.com', 'bankofamerica.com'],
    ['wellsfagro.com', 'wellsfargo.com'],
    ['instagrram.com', 'instagram.com'],
  ])('flags %s as close to %s', (host, brand) => {
    expect(analyzeHostname(host, rules)).toMatchObject({ kind: 'near', brand });
  });

  it.each([
    'paypal.com',
    'www.paypal.com',
    'accounts.google.com',
    'google.de',
    'amazon.co.uk',
    'bbc.co.uk',
    'github.io',
    'example.com',
    'fernleaf-books.test',
    'localhost',
    '127.0.0.1',
    'xn--mnchen-3ya.de',
    // Honest words one letter from a famous name.
    'strike.com',
    'goggle.com',
    'finance.com',
    'interest.com',
    'twister.com',
    // Too short to judge by typos.
    'apply.com',
    'phase.com',
    'stack.com',
    // A typo-distance match on another ending is not flagged.
    'paypall.net',
    // Two typos in a short name is too loose.
    'paipol.com',
  ])('does not flag %s', (host) => {
    expect(analyzeHostname(host, rules)).toBeNull();
  });

  it('never flags a domain from the bundled list, or anything under one', () => {
    const all = loadRules();
    for (const domain of all.topDomains) {
      expect(analyzeHostname(domain, rules), domain).toBeNull();
      expect(analyzeHostname(`www.${domain}`, rules), domain).toBeNull();
    }
    expect(all.topDomains.length).toBeGreaterThan(150);
  });

  it('follows the rule files: a new well-known domain is protected at once', () => {
    const raw = bundledRawRules();
    const custom = compileRules({ ...raw, topDomains: { domains: ['fernleaf-books.test'] } }).lookalike;
    expect(analyzeHostname('fernleaf-b00ks.test', custom)).toMatchObject({
      kind: 'confusable',
      brand: 'fernleaf-books.test',
    });
    expect(analyzeHostname('paypa1.com', custom)).toBeNull();
  });
});

describe('lookalike detector', () => {
  const detect = (hostname: string, doc: Document = document) =>
    createLookalikeDetector(rules, new DefaultDetectorEnv({ hostname })).detect(doc);

  it('reports the page itself, at high severity, with no fix', () => {
    const [finding] = detect('paypa1.com');
    expect(finding).toMatchObject({
      detectorId: 'lookalike',
      severity: 'high',
      elementSelector: 'html',
      plainExplanation: 'This address is paypa1.com. It looks like paypal.com, but it is not the same site.',
    });
    expect(finding!.fix).toBeUndefined();
  });

  it('explains a homograph without repeating the unreadable address', () => {
    expect(detect('xn--pypal-4ve.com')[0]!.plainExplanation).toBe(
      'This address uses look-alike letters to copy paypal.com. It is not the same site.',
    );
  });

  it('reports a near miss at medium severity', () => {
    expect(detect('paypall.com')[0]).toMatchObject({
      severity: 'medium',
      plainExplanation: 'This address is paypall.com. It is very close to paypal.com, so check you are in the right place.',
    });
  });

  it('reads the hostname from the document when none is stated', async () => {
    const page = await loadFixture('lookalike');
    // An iframe from srcdoc has no hostname: nothing to judge.
    expect(createLookalikeDetector(rules, new DefaultDetectorEnv()).detect(page.doc)).toEqual([]);
  });
});

describe('lookalike banner', () => {
  function start(doc: Document, hostname: string, settings: Settings = defaultSettings()) {
    const calls = { leave: 0, trusted: [] as string[], counts: [] as number[] };
    const controller = new Controller({
      doc,
      rules: loadRules(),
      settings,
      hostname,
      hooks: {
        onLeavePage: () => calls.leave++,
        onTrustSite: (host) => calls.trusted.push(host),
        onCount: (count) => calls.counts.push(count),
      },
    });
    controllers.push(controller);
    controller.start();
    const root = doc.querySelector(OVERLAY_TAG)?.shadowRoot ?? null;
    return { controller, calls, root };
  }

  const banner = (root: ShadowRoot | null) => root!.querySelector<HTMLElement>('.banner');

  it('shows a warning that does not block the page or take focus', async () => {
    const page = await loadFixture('lookalike');
    const { root, calls } = start(page.doc, 'paypa1.com');

    const region = banner(root)!;
    expect(region.getAttribute('role')).toBe('region');
    expect(region.getAttribute('aria-label')).toBe('Web address warning');
    expect(region.hasAttribute('aria-modal')).toBe(false);
    // The words are announced on arrival.
    const alert = region.querySelector('[role="alert"]')!;
    expect(alert.querySelector('h2')!.textContent).toBe('This may be a fake website');
    expect(alert.querySelector('.banner-message')!.textContent).toBe(
      'This address is paypa1.com. It looks like paypal.com, but it is not the same site.',
    );
    expect(region.querySelector('.banner-host')!.textContent).toBe('paypa1.com');

    // The page stays usable: not inert, focus not moved, no full-screen cover.
    expect(page.doc.body.inert).toBe(false);
    expect(root!.activeElement).toBeNull();
    const rect = region.getBoundingClientRect();
    expect(rect.height).toBeLessThan(page.doc.defaultView!.innerHeight / 2);
    expect(root!.querySelector('.backdrop')).toBeNull();
    // The finding is counted and listed like any other.
    expect(root!.querySelector<HTMLElement>('.launcher')!.hidden).toBe(false);
    expect(calls.counts.at(-1)).toBe(1);
    // Every button is big enough to hit.
    for (const button of Array.from(region.querySelectorAll('button'))) {
      const box = button.getBoundingClientRect();
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.height).toBeGreaterThanOrEqual(24);
    }
  });

  it('does not trap Tab', async () => {
    const page = await loadFixture('lookalike');
    const { root } = start(page.doc, 'paypa1.com');
    const buttons = Array.from(banner(root)!.querySelectorAll('button'));
    const view = page.doc.defaultView as Window & typeof globalThis;
    for (const [button, shiftKey] of [[buttons.at(-1)!, false], [buttons[0]!, true]] as const) {
      button.focus();
      const event = new view.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, composed: true, cancelable: true });
      button.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
  });

  it('"Leave this page" asks the browser to leave', async () => {
    const page = await loadFixture('lookalike');
    const { root, calls } = start(page.doc, 'paypa1.com');
    root!.querySelector<HTMLButtonElement>('[data-action="leave"]')!.click();
    expect(calls.leave).toBe(1);
  });

  it('"Dismiss" closes the warning for this page load and keeps the finding open', async () => {
    const page = await loadFixture('lookalike');
    const { root, calls, controller } = start(page.doc, 'paypa1.com');
    root!.querySelector<HTMLButtonElement>('[data-action="dismiss-banner"]')!.click();

    expect(banner(root)).toBeNull();
    expect(calls.trusted).toEqual([]);
    expect(controller.getState().findings.map((f) => f.status)).toEqual(['open']);
    expect(calls.counts.at(-1)).toBe(1);
    expect(root!.querySelector('[role="status"]')!.textContent).toContain('Warning closed');

    // It does not come back while the page changes.
    page.doc.body.append(page.doc.createElement('p'));
    controller.runNow();
    expect(banner(root)).toBeNull();
  });

  it('Escape closes the warning when focus is inside it', async () => {
    const page = await loadFixture('lookalike');
    const { root } = start(page.doc, 'paypa1.com');
    const view = page.doc.defaultView as Window & typeof globalThis;
    const leave = root!.querySelector<HTMLButtonElement>('[data-action="leave"]')!;
    leave.focus();
    leave.dispatchEvent(new view.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true }));
    expect(banner(root)).toBeNull();
    // Focus lands on the launcher, not nowhere.
    expect(root!.activeElement).toBe(root!.querySelector('.launcher'));
  });

  it('"Do not warn me on this site" hides the finding and remembers the choice', async () => {
    const page = await loadFixture('lookalike');
    const { root, calls, controller } = start(page.doc, 'paypa1.com');
    root!.querySelector<HTMLButtonElement>('[data-action="stay"]')!.click();

    expect(banner(root)).toBeNull();
    expect(calls.trusted).toEqual(['paypa1.com']);
    expect(controller.getState().findings.map((f) => f.status)).toEqual(['dismissed']);
    expect(calls.counts.at(-1)).toBe(0);

    page.doc.body.append(page.doc.createElement('p'));
    controller.runNow();
    expect(banner(root)).toBeNull();
  });

  it('shows no warning on a site the user asked not to be warned about', async () => {
    const page = await loadFixture('lookalike');
    const trusted = withHost(defaultSettings(), 'trustedLookalikes', 'paypa1.com', true);
    const { controller, calls } = start(page.doc, 'paypa1.com', trusted);
    expect(page.doc.querySelector(OVERLAY_TAG)?.shadowRoot?.querySelector('.banner')).toBeNull();
    expect(controller.getState().findings.map((f) => f.status)).toEqual(['dismissed']);
    expect(calls.counts).toEqual([0]);
  });

  it('lists a near miss without a banner', async () => {
    const page = await loadFixture('lookalike');
    const { root, controller } = start(page.doc, 'paypall.com');
    expect(root!.querySelector('.banner')).toBeNull();
    expect(controller.getState().findings).toHaveLength(1);

    const launcher = root!.querySelector<HTMLButtonElement>('.launcher')!;
    expect(launcher.hidden).toBe(false);
    launcher.click();
    const item = root!.querySelector('.item')!;
    expect(item.querySelector('h3')!.textContent).toBe('1Look-alike web address');
    expect(item.querySelector('.note')!.textContent).toBe('No automatic fix for this one.');
    // The warning is about the address, so there is no badge and nothing to scroll to.
    expect(root!.querySelectorAll('.badge')).toHaveLength(0);
    expect(item.querySelector('[data-action="show"]')).toBeNull();
  });

  it('removes the warning when the detector is switched off', async () => {
    const page = await loadFixture('lookalike');
    const { controller, root } = start(page.doc, 'paypa1.com');
    expect(root!.querySelector('.banner')).not.toBeNull();
    const off = defaultSettings();
    off.detectors.lookalike = false;
    controller.setSettings(off);
    await vi.waitFor(() => expect(root!.querySelector('.banner')).toBeNull());
  });

  it('does nothing on an honest address', async () => {
    const page = await loadFixture('lookalike');
    const { controller } = start(page.doc, 'fernleaf-books.test');
    expect(page.doc.querySelector(OVERLAY_TAG)).toBeNull();
    expect(controller.getState().findings).toEqual([]);
  });
});
