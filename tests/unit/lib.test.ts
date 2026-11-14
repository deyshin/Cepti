import { afterEach, describe, expect, it } from 'vitest';
import { composite, contrastRatio, effectiveBackground, parseColor, textContrast } from '@/lib/color';
import { buttonLabel, collectTextNodes, labelTextFor, readableText } from '@/lib/dom';
import { resolveSelector, selectorFor } from '@/lib/selector';
import { defaultSettings, isPaused, normalizeSettings, withHost } from '@/lib/settings';
import { excerpt, fillTemplate, normalizeText, shortHash } from '@/lib/text';
import { BADGE, DARK, LIGHT, type Palette } from '@/overlay/tokens';
import { removeSandboxes, sandbox } from './helpers/fixture';

afterEach(removeSandboxes);

describe('text helpers', () => {
  it('straightens quotes and collapses whitespace', () => {
    expect(normalizeText('  No thanks,\n I don’t   want “this” now ')).toBe('No thanks, I don\'t want "this" now');
  });

  it('shortens long text at a word boundary', () => {
    const text = 'Subscribe and save: send me a new pair of earbuds every single month until I cancel';
    const short = excerpt(text, 40);
    expect(short.length).toBeLessThanOrEqual(41);
    expect(short.endsWith('…')).toBe(true);
    expect(text.startsWith(short.slice(0, -1))).toBe(true);
    expect(excerpt('Short', 40)).toBe('Short');
  });

  it('fills templates and leaves unknown placeholders alone', () => {
    expect(fillTemplate('{a} and {b} and {c}', { a: 1, b: 'two' })).toBe('1 and two and {c}');
  });

  it('hashes to a stable 8-character hex string', () => {
    expect(shortHash('https://example.com/a')).toMatch(/^[0-9a-f]{8}$/);
    expect(shortHash('a')).toBe(shortHash('a'));
    expect(shortHash('a')).not.toBe(shortHash('b'));
  });
});

describe('selectorFor', () => {
  it('uses a hand-written id when it is unique', () => {
    const box = sandbox((c) => {
      const el = document.createElement('p');
      el.id = 'promo-banner';
      c.append(el);
    });
    expect(selectorFor(box.querySelector('p')!)).toBe('#promo-banner');
  });

  it('builds a structural path when there is no usable id', () => {
    const box = sandbox((c) => {
      c.id = 'box';
      for (let i = 0; i < 3; i++) {
        const row = document.createElement('div');
        const link = document.createElement('a');
        link.textContent = `link ${i}`;
        row.append(document.createElement('span'), link);
        c.append(row);
      }
    });
    const target = box.querySelectorAll('a')[2]!;
    const selector = selectorFor(target);
    expect(selector).toBe('#box > div:nth-of-type(3) > a:nth-of-type(1)');
    expect(resolveSelector(document, selector)).toBe(target);
  });

  it('skips ids that are duplicated or look generated', () => {
    const box = sandbox((c) => {
      for (const id of ['dup', 'dup', 'ember12345', ':r1:', 'a1b2c3d4e5f6']) {
        const el = document.createElement('i');
        el.id = id;
        c.append(el);
      }
    });
    for (const el of Array.from(box.querySelectorAll('i'))) {
      const selector = selectorFor(el);
      expect(selector).not.toContain('#');
      expect(document.querySelectorAll(selector)).toHaveLength(1);
      expect(resolveSelector(document, selector)).toBe(el);
    }
  });

  it('returns null for a selector that no longer matches or is malformed', () => {
    expect(resolveSelector(document, '#definitely-not-here')).toBeNull();
    expect(resolveSelector(document, 'a[[')).toBeNull();
  });
});

describe('dom helpers', () => {
  it('reads a button caption from text, value attribute, or aria-label', () => {
    const box = sandbox((c) => {
      const b = document.createElement('button');
      b.textContent = '  Buy   now ';
      const submit = document.createElement('input');
      submit.type = 'submit';
      submit.setAttribute('value', 'Send it');
      const icon = document.createElement('button');
      icon.setAttribute('aria-label', 'Close');
      c.append(b, submit, icon);
    });
    const [b, icon] = Array.from(box.querySelectorAll('button'));
    expect(buttonLabel(b!)).toBe('Buy now');
    expect(buttonLabel(box.querySelector('input')!)).toBe('Send it');
    expect(buttonLabel(icon!)).toBe('Close');
  });

  it('reads neighboring blocks as separate words, and skips text that is not displayed', () => {
    const box = sandbox((c) => {
      const label = document.createElement('label');
      label.id = 'stacked';
      const name = document.createElement('span');
      name.style.display = 'block';
      name.textContent = 'Newsletter';
      const hint = document.createElement('small');
      hint.style.display = 'block';
      hint.textContent = 'Weekly deals';
      const gone = document.createElement('span');
      gone.style.display = 'none';
      gone.textContent = 'insurance';
      label.append(name, hint, gone);

      const button = document.createElement('button');
      button.id = 'two-line';
      const first = document.createElement('div');
      first.textContent = 'No thanks,';
      const second = document.createElement('div');
      second.textContent = 'I hate saving money';
      button.append(first, second);
      c.append(label, button);
    });
    const label = box.querySelector('#stacked')!;
    expect(label.textContent).toBe('NewsletterWeekly dealsinsurance');
    expect(readableText(label)).toBe('Newsletter Weekly deals');
    expect(buttonLabel(box.querySelector('#two-line')!)).toBe('No thanks, I hate saving money');
  });

  it('never returns what was typed into a field', () => {
    const box = sandbox((c) => {
      const text = document.createElement('input');
      text.type = 'text';
      text.setAttribute('value', 'attribute text');
      text.value = 'typed secret';
      const password = document.createElement('input');
      password.type = 'password';
      password.value = 'hunter2';
      c.append(text, password);
    });
    for (const input of Array.from(box.querySelectorAll('input'))) expect(buttonLabel(input)).toBe('');
  });

  it('finds a control’s label through for=, wrapping, aria-labelledby, and the row it sits in', () => {
    const box = sandbox((c) => {
      const viaFor = document.createElement('input');
      viaFor.type = 'checkbox';
      viaFor.id = 'via-for';
      const forLabel = document.createElement('label');
      forLabel.htmlFor = 'via-for';
      forLabel.textContent = 'By for';

      const wrap = document.createElement('label');
      const wrapped = document.createElement('input');
      wrapped.type = 'checkbox';
      wrapped.id = 'wrapped';
      wrap.append(wrapped, ' By wrapping');

      const text = document.createElement('span');
      text.id = 'lbl';
      text.textContent = 'By aria';
      const aria = document.createElement('div');
      aria.id = 'aria';
      aria.setAttribute('role', 'switch');
      aria.setAttribute('aria-labelledby', 'lbl');

      const row = document.createElement('div');
      const caption = document.createElement('span');
      caption.textContent = 'By row';
      const bare = document.createElement('div');
      bare.id = 'bare';
      bare.setAttribute('role', 'switch');
      row.append(caption, bare);

      c.append(viaFor, forLabel, wrap, text, aria, row);
    });
    expect(labelTextFor(box.querySelector('#via-for')!, 300)).toBe('By for');
    expect(labelTextFor(box.querySelector('#wrapped')!, 300)).toBe('By wrapping');
    expect(labelTextFor(box.querySelector('#aria')!, 300)).toBe('By aria');
    expect(labelTextFor(box.querySelector('#bare')!, 300)).toBe('By row');
  });

  it('collects page text but skips scripts, code, editable regions and form fields', () => {
    sandbox((c) => {
      const p = document.createElement('p');
      p.textContent = 'MARK visible';
      const script = document.createElement('script');
      script.type = 'text/plain';
      script.textContent = 'MARK script';
      const code = document.createElement('code');
      code.textContent = 'MARK code';
      const editable = document.createElement('div');
      editable.contentEditable = 'true';
      editable.textContent = 'MARK typed';
      const area = document.createElement('textarea');
      area.textContent = 'MARK textarea';
      c.append(p, script, code, editable, area);
    });
    const found = collectTextNodes(document, (text) => text.includes('MARK')).map((n) => n.nodeValue);
    expect(found).toEqual(['MARK visible']);
  });
});

describe('color helpers', () => {
  it('parses the forms getComputedStyle returns', () => {
    expect(parseColor('rgb(255, 0, 128)')).toEqual({ r: 255, g: 0, b: 128, a: 1 });
    expect(parseColor('rgba(0, 0, 0, 0.5)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 });
    expect(parseColor('rgb(10 20 30 / 25%)')).toEqual({ r: 10, g: 20, b: 30, a: 0.25 });
    expect(parseColor('color(srgb 1 0.5 0 / 0.5)')).toEqual({ r: 255, g: 127.5, b: 0, a: 0.5 });
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('#10182880')?.a).toBeCloseTo(0.5, 1);
    expect(parseColor('transparent')?.a).toBe(0);
  });

  it('resolves other color syntaxes by painting them, and rejects nonsense', () => {
    const viaCanvas = parseColor('hsl(0 100% 50%)', document);
    expect(viaCanvas).toMatchObject({ r: 255, g: 0, b: 0 });
    expect(parseColor('hsl(0 100% 50%)')).not.toBeNull(); // cached now
    expect(parseColor('not-a-color', document)).toBeNull();
    expect(parseColor('', document)).toBeNull();
  });

  it('computes WCAG contrast ratios', () => {
    const white = parseColor('#ffffff')!;
    const black = parseColor('#000000')!;
    expect(contrastRatio(white, black)).toBeCloseTo(21, 5);
    expect(contrastRatio(white, white)).toBe(1);
    // The classic near-miss: #777 on white is 4.48:1.
    expect(contrastRatio(parseColor('#777777')!, white)).toBeCloseTo(4.48, 2);
    expect(contrastRatio(parseColor('#767676')!, white)).toBeGreaterThanOrEqual(4.5);
  });

  it('layers translucent backgrounds over the nearest solid one', () => {
    const box = sandbox((c) => {
      c.style.background = 'rgb(0, 0, 0)';
      const mid = document.createElement('div');
      mid.style.background = 'rgba(255, 255, 255, 0.5)';
      const inner = document.createElement('span');
      inner.textContent = 'x';
      mid.append(inner);
      c.append(mid);
    });
    const bg = effectiveBackground(box.querySelector('span')!)!;
    expect(Math.round(bg.r)).toBe(128);
    expect(composite({ r: 255, g: 255, b: 255, a: 0.5 }, { r: 0, g: 0, b: 0, a: 1 }).r).toBe(127.5);
  });

  it('gives up on gradients and pictures instead of guessing', () => {
    const box = sandbox((c) => {
      c.style.background = 'linear-gradient(red, blue)';
      c.append(document.createElement('span'));
    });
    expect(effectiveBackground(box.querySelector('span')!)).toBeNull();
    expect(textContrast(box.querySelector('span')!)).toBeNull();
  });

  it('counts opacity against text contrast', () => {
    const box = sandbox((c) => {
      c.style.background = '#ffffff';
      const solid = document.createElement('p');
      solid.style.color = '#000000';
      solid.textContent = 'solid';
      const faded = document.createElement('p');
      faded.style.cssText = 'color: #000000; opacity: 0.3;';
      faded.textContent = 'faded';
      c.append(solid, faded);
    });
    const [solid, faded] = Array.from(box.querySelectorAll('p'));
    expect(textContrast(solid!)!.ratio).toBeCloseTo(21, 1);
    expect(textContrast(faded!)!.ratio).toBeLessThan(3);
  });
});

describe('color tokens meet WCAG 2.2 AA', () => {
  const ratio = (a: string, b: string) => contrastRatio(parseColor(a)!, parseColor(b)!);
  const palettes: [string, Palette][] = [
    ['light', LIGHT],
    ['dark', DARK],
  ];

  it.each(palettes)('%s: text on both surfaces is at least 4.5:1', (_name, p) => {
    for (const surface of [p.surface, p.surfaceAlt]) {
      for (const color of [p.text, p.textMuted, p.high, p.medium, p.low, p.success]) {
        expect(ratio(color, surface), `${color} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it.each(palettes)('%s: primary button text and accent are readable', (_name, p) => {
    expect(ratio(p.onAccent, p.accent)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(p.accent, p.surface)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(palettes)('%s: borders and focus rings are at least 3:1', (_name, p) => {
    for (const surface of [p.surface, p.surfaceAlt]) {
      expect(ratio(p.border, surface), `border on ${surface}`).toBeGreaterThanOrEqual(3);
      expect(ratio(p.focus, surface), `focus on ${surface}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('badge number and ring contrast with the badge fill', () => {
    expect(ratio(BADGE.text, BADGE.fill)).toBeGreaterThanOrEqual(7);
    expect(ratio(BADGE.ring, BADGE.fill)).toBeGreaterThanOrEqual(3);
  });
});

describe('settings', () => {
  it('defaults to every detector on, badges on, nothing paused', () => {
    const settings = defaultSettings();
    expect(Object.values(settings.detectors).every(Boolean)).toBe(true);
    expect(settings).toMatchObject({ showBadges: true, pausedSites: [], trustedLookalikes: [] });
  });

  it('repairs broken or partial stored settings', () => {
    expect(normalizeSettings(null)).toEqual(defaultSettings());
    expect(normalizeSettings('garbage')).toEqual(defaultSettings());
    const repaired = normalizeSettings({
      detectors: { scarcity: false, bogus: false, consent: 'yes' },
      showBadges: 'no',
      pausedSites: ['Example.COM.', 42, 'example.com', ''],
    });
    expect(repaired.detectors.scarcity).toBe(false);
    expect(repaired.detectors.consent).toBe(true);
    expect('bogus' in repaired.detectors).toBe(false);
    expect(repaired.showBadges).toBe(true);
    expect(repaired.pausedSites).toEqual(['example.com']);
  });

  it('adds and removes hosts without changing the original', () => {
    const base = defaultSettings();
    const paused = withHost(base, 'pausedSites', 'Shop.Example', true);
    expect(base.pausedSites).toEqual([]);
    expect(isPaused(paused, 'shop.example')).toBe(true);
    expect(isPaused(withHost(paused, 'pausedSites', 'shop.example', false), 'shop.example')).toBe(false);
  });
});
