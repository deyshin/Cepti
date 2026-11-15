import { afterEach, describe, expect, it } from 'vitest';
import { createAdLabelDetector } from '@/detectors/ad-label';
import { createAutoplayDetector, secondsLeft } from '@/detectors/autoplay';
import { DefaultDetectorEnv } from '@/detectors/env';
import { createReopenDetector } from '@/detectors/reopen';
import { applyFix } from '@/fixes';
import { loadRules } from '@/rules';
import { loadFixture, removeAllFixtures, removeSandboxes, sandbox, wait } from './helpers/fixture';

const rules = loadRules();

afterEach(() => {
  removeAllFixtures();
  removeSandboxes();
});

const selectors = (findings: { elementSelector: string }[]) => findings.map((f) => f.elementSelector).sort();

describe('advert label detector', () => {
  const detect = (doc: Document) => createAdLabelDetector(rules.adLabel, new DefaultDetectorEnv()).detect(doc);

  it('flags tiny and faint labels on the specimen page, and not the readable one', async () => {
    const page = await loadFixture('ad-label');
    const findings = detect(page.doc);
    expect(selectors(findings)).toEqual(['#ad-1', '#ad-2', '#ad-3']);
    const text = Object.fromEntries(findings.map((f) => [f.elementSelector, f.plainExplanation]));
    expect(text['#ad-1']).toContain('small and faint');
    expect(text['#ad-2']).toContain('very small');
    expect(text['#ad-3']).toContain('very faint');
  });

  it('the fix makes the label readable, and undo leaves no trace', async () => {
    const page = await loadFixture('ad-label');
    const finding = detect(page.doc).find((f) => f.elementSelector === '#ad-1')!;
    const el = page.doc.querySelector('#ad-1')!;
    const before = el.outerHTML;
    const undo = applyFix(el, finding.fix!)!;
    expect(selectors(detect(page.doc))).toEqual(['#ad-2', '#ad-3']);
    undo();
    expect(el.outerHTML).toBe(before);
  });

  function label(text: string, style: string): Document {
    return sandbox((container) => {
      container.style.cssText = 'background: #fff; color: #111; font: 16px sans-serif;';
      const span = document.createElement('span');
      span.id = 'x';
      span.textContent = text;
      span.style.cssText = style;
      container.append(span);
    }).ownerDocument;
  }

  it.each(['Sponsored', 'Promoted', 'Ad', 'Paid partnership', 'Sponsored by Kettle Co', '· Sponsored ·'])('knows "%s" as a label', (text) => {
    expect(selectors(detect(label(text, 'font-size: 9px; color: #ccc;')))).toEqual(['#x']);
  });

  it.each(['Add to cart', 'Read our advertising policy for details', 'Paid in full', 'Partner login'])('does not take "%s" for a label', (text) => {
    expect(detect(label(text, 'font-size: 9px; color: #ccc;'))).toEqual([]);
  });

  it('leaves a readable label alone', () => {
    expect(detect(label('Sponsored', 'font-size: 13px; color: #333;'))).toEqual([]);
  });
});

describe('returning pop-up detector', () => {
  it('flags a box only after the visitor closed it and it came back', async () => {
    const page = await loadFixture('reopen');
    const env = new DefaultDetectorEnv();
    const detector = createReopenDetector(rules.reopen, env);
    expect(detector.detect(page.doc)).toEqual([]);

    const close = page.doc.querySelector<HTMLElement>('#promo-close')!;
    env.markTouched(close);
    close.click();
    expect(detector.detect(page.doc)).toEqual([]); // gone: nothing to flag

    await wait(1800);
    const findings = detector.detect(page.doc);
    expect(selectors(findings)).toEqual(['#promo']);
    expect(findings[0]!.fix).toMatchObject({ kind: 'hide-with-note' });

    // The fix keeps it closed, and undo puts the page back exactly.
    const promo = page.doc.querySelector('#promo')!;
    const before = page.doc.body.innerHTML; // lint-allow: no-html-injection
    const undo = applyFix(promo, findings[0]!.fix!)!;
    expect(detector.detect(page.doc)).toEqual([]);
    undo();
    expect(page.doc.body.innerHTML).toBe(before); // lint-allow: no-html-injection
  });

  it('says nothing about a box that stays closed', async () => {
    const page = await loadFixture('reopen');
    const env = new DefaultDetectorEnv();
    const detector = createReopenDetector(rules.reopen, env);
    detector.detect(page.doc);
    const close = page.doc.querySelector<HTMLElement>('#help-close')!;
    env.markTouched(close);
    close.click();
    detector.detect(page.doc);
    await wait(600);
    expect(detector.detect(page.doc)).toEqual([]);
  });

  it('says nothing when the page hid and re-showed a box the visitor never used', async () => {
    const page = await loadFixture('reopen');
    const detector = createReopenDetector(rules.reopen, new DefaultDetectorEnv());
    const promo = page.doc.querySelector<HTMLElement>('#promo')!;
    detector.detect(page.doc);
    promo.hidden = true;
    detector.detect(page.doc);
    promo.hidden = false;
    expect(detector.detect(page.doc)).toEqual([]);
  });

  it('says nothing when the box returns long after it was closed', async () => {
    const page = await loadFixture('reopen');
    let now = 1_000_000;
    const env = new DefaultDetectorEnv({ now: () => now });
    const detector = createReopenDetector(rules.reopen, env);
    const promo = page.doc.querySelector<HTMLElement>('#promo')!;
    detector.detect(page.doc);
    env.markTouched(page.doc.querySelector('#promo-yes')!);
    promo.hidden = true;
    detector.detect(page.doc);
    now += (rules.reopen.withinSeconds + 5) * 1000;
    promo.hidden = false;
    expect(detector.detect(page.doc)).toEqual([]);
  });
});

describe('autoplay detector', () => {
  it('flags the clock once it has been seen ticking, and not the still ones', async () => {
    const page = await loadFixture('autoplay');
    const detector = createAutoplayDetector(rules.autoplay, new DefaultDetectorEnv());
    expect(detector.detect(page.doc)).toEqual([]); // one look is not evidence
    await wait(1300);
    const findings = detector.detect(page.doc);
    expect(selectors(findings)).toEqual(['#up-next']);
    expect(findings[0]!.fix).toBeUndefined();
    expect(findings[0]!.severity).toBe('low');
  });

  it.each([
    ['Next episode in 8', 8],
    ['Up next in 5s', 5],
    ['Autoplay in 10 seconds', 10],
    ['Starting in 7 seconds: next video', 7],
  ])('reads "%s"', (text, seconds) => {
    expect(secondsLeft(text, rules.autoplay)).toBe(seconds);
  });

  it.each(['Next train in 5 minutes', 'Next episode in 3 days', 'Next sale in 12:30', 'Ships in 5 days', 'Next'])('ignores "%s"', (text) => {
    expect(secondsLeft(text, rules.autoplay)).toBeNull();
  });
});
