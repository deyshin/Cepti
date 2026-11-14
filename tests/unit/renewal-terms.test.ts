import { afterEach, describe, expect, it } from 'vitest';
import { DefaultDetectorEnv } from '@/detectors/env';
import { createRenewalTermsDetector } from '@/detectors/renewal-terms';
import { applyFix } from '@/fixes';
import { textContrast } from '@/lib/color';
import { loadRules } from '@/rules';
import { loadFixture, removeAllFixtures, removeSandboxes, sandbox } from './helpers/fixture';

const rules = loadRules().renewalTerms;

afterEach(() => {
  removeAllFixtures();
  removeSandboxes();
});

function detectIn(doc: Document) {
  const env = new DefaultDetectorEnv();
  return { env, findings: createRenewalTermsDetector(rules, env).detect(doc) };
}

/** One paragraph of renewal text with the given inline style, on a white box. */
function terms(style: string, text = 'Your plan auto-renews at $9.99 per month.'): HTMLElement {
  const box = sandbox((container) => {
    container.style.background = '#ffffff';
    const p = document.createElement('p');
    p.id = 'terms';
    p.style.cssText = style;
    p.textContent = text;
    container.append(p);
  });
  return box.querySelector<HTMLElement>('#terms')!;
}

describe('buried renewal terms on the specimen page', () => {
  it('flags the four hard-to-read notices and says why each is hard to read', async () => {
    const page = await loadFixture('renewal-terms');
    const { findings } = detectIn(page.doc);

    const why = Object.fromEntries(findings.map((f) => [f.elementSelector, f.plainExplanation]));
    expect(why).toEqual({
      '#tiny': 'This text says you will be charged again later. It is very small, so it is easy to miss.',
      '#faint': 'This text says you will be charged again later. It is faint, so it is easy to miss.',
      '#both': 'This text says you will be charged again later. It is small and faint, so it is easy to miss.',
      '#ghost': 'This text says you will be charged again later. It is faint, so it is easy to miss.',
    });
    for (const finding of findings) {
      expect(finding.severity).toBe('high');
      expect(finding.fix).toEqual({
        kind: 'make-readable',
        label: 'Make this text easy to read',
        fontSizePx: 16,
        color: '#000000',
        background: '#ffffff',
      });
    }
  });

  it('leaves readable terms alone: plain text, large text, and text over a gradient', async () => {
    const page = await loadFixture('renewal-terms');
    const flagged = detectIn(page.doc).findings.map((f) => f.elementSelector);
    for (const id of ['#clear', '#banner', '#photo']) expect(flagged).not.toContain(id);
  });
});

describe('thresholds', () => {
  it('flags text under 12px and accepts 12px', () => {
    terms('font-size: 11.5px; color: #000;');
    expect(detectIn(document).findings).toHaveLength(1);
    removeSandboxes();
    terms('font-size: 12px; color: #000;');
    expect(detectIn(document).findings).toHaveLength(0);
  });

  it('flags contrast under 4.5:1 and accepts 4.5:1 and above', () => {
    // #777777 on white is 4.48:1; #767676 is 4.54:1.
    terms('font-size: 16px; color: #777777;');
    expect(detectIn(document).findings).toHaveLength(1);
    removeSandboxes();
    terms('font-size: 16px; color: #767676;');
    expect(detectIn(document).findings).toHaveLength(0);
  });

  it('applies the 3:1 allowance to large text only', () => {
    // #949494 on white is about 3.03:1.
    terms('font-size: 24px; color: #949494;');
    expect(detectIn(document).findings).toHaveLength(0);
    removeSandboxes();
    terms('font-size: 19px; font-weight: 700; color: #949494;');
    expect(detectIn(document).findings).toHaveLength(0);
    removeSandboxes();
    terms('font-size: 19px; font-weight: 400; color: #949494;');
    expect(detectIn(document).findings).toHaveLength(1);
  });

  it('counts opacity inherited from a parent', () => {
    const p = terms('font-size: 16px; color: #000;');
    p.parentElement!.style.opacity = '0.3';
    const { findings } = detectIn(document);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.plainExplanation).toContain('faint');
  });

  it('judges size only when the background is a picture or gradient', () => {
    const p = terms('font-size: 14px; color: #dddddd;');
    p.parentElement!.style.background = 'linear-gradient(#fff, #eee)';
    expect(detectIn(document).findings).toHaveLength(0);
    p.style.fontSize = '9px';
    expect(detectIn(document).findings).toHaveLength(1);
  });

  it('only looks at text about renewal, billing or cancelling', () => {
    terms('font-size: 8px; color: #cccccc;', 'Photos are for illustration only. Colours may vary.');
    expect(detectIn(document).findings).toHaveLength(0);
  });

  it.each([
    'Auto-renews yearly',
    'Your membership will renew automatically',
    'Recurring billing',
    'Billed monthly after the first week',
    'You will be charged when the trial ends',
    'Cancel at any time',
    'Continues until you cancel',
    'Your free trial converts to a paid plan',
    '7 days free, then $9.99/month',
  ])('recognizes "%s"', (text) => {
    terms('font-size: 9px; color: #000;', text);
    expect(detectIn(document).findings).toHaveLength(1);
  });

  it('flags the element that actually holds the words, not its container', () => {
    const box = sandbox((container) => {
      container.style.background = '#fff';
      const wrap = document.createElement('div');
      wrap.id = 'wrap';
      const small = document.createElement('small');
      small.id = 'inner';
      small.style.cssText = 'font-size: 9px; color: #000;';
      small.textContent = 'Auto-renews monthly.';
      wrap.append('Premium plan. ', small);
      container.append(wrap);
    });
    expect(box.querySelector('#inner')).not.toBeNull();
    expect(detectIn(document).findings.map((f) => f.elementSelector)).toEqual(['#inner']);
  });
});

describe('make-readable fix', () => {
  it('sets 16px black on white at full opacity, clears the finding, and can be undone', async () => {
    const page = await loadFixture('renewal-terms');
    const { env, findings } = detectIn(page.doc);
    const ghost = env.elementFor(findings.find((f) => f.elementSelector === '#ghost')!.id) as HTMLElement;
    const view = page.doc.defaultView!;
    const before = ghost.getAttribute('style');

    const undo = applyFix(ghost, findings[0]!.fix!);
    const style = view.getComputedStyle(ghost);
    expect(style.fontSize).toBe('16px');
    expect(style.color).toBe('rgb(0, 0, 0)');
    expect(style.backgroundColor).toBe('rgb(255, 255, 255)');
    expect(style.opacity).toBe('1');
    expect(textContrast(ghost)!.ratio).toBeCloseTo(21, 1);
    expect(detectIn(page.doc).findings.map((f) => f.elementSelector)).not.toContain('#ghost');

    // Undo leaves no trace: not even an empty style attribute.
    undo?.();
    expect(ghost.getAttribute('style')).toBe(before);
    expect(ghost.outerHTML).not.toContain('style');
    expect(view.getComputedStyle(ghost).opacity).toBe('0.35');
    expect(detectIn(page.doc).findings.map((f) => f.elementSelector)).toContain('#ghost');
  });

  it('wins over the page’s own !important rules', () => {
    const p = terms('', 'Auto-renews monthly.');
    const style = document.createElement('style');
    style.dataset.sandbox = 'true';
    style.textContent = '#terms { font-size: 8px !important; color: #ddd !important; }';
    document.head.append(style);
    expect(detectIn(document).findings).toHaveLength(1);

    applyFix(p, { kind: 'make-readable', label: 'x', fontSizePx: 16, color: '#000000', background: '#ffffff' });
    expect(getComputedStyle(p).fontSize).toBe('16px');
    expect(getComputedStyle(p).color).toBe('rgb(0, 0, 0)');
  });
});
