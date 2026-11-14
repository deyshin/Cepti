import { afterEach, describe, expect, it } from 'vitest';
import { DefaultDetectorEnv } from '@/detectors/env';
import { createPrecheckedDetector } from '@/detectors/prechecked';
import { applyFix } from '@/fixes';
import { ATTR_FIXED } from '@/lib/ns';
import { loadRules } from '@/rules';
import { loadFixture, removeAllFixtures } from './helpers/fixture';

const rules = loadRules().prechecked;

afterEach(removeAllFixtures);

function detectIn(doc: Document, env = new DefaultDetectorEnv()) {
  return { env, findings: createPrecheckedDetector(rules, env).detect(doc) };
}

describe('pre-checked box detector', () => {
  it('finds the five boxes ticked for the shopper, and only those', async () => {
    const page = await loadFixture('prechecked');
    const { env, findings } = detectIn(page.doc);

    expect(findings.map((f) => f.elementSelector)).toEqual([
      '#insurance',
      '#priority',
      '#autoship',
      '#newsletter',
      '#partners',
    ]);
    for (const finding of findings) {
      expect(finding.fix).toEqual({ kind: 'uncheck', label: rules.fix.label });
      expect(page.doc.querySelector(finding.elementSelector)).toBe(env.elementFor(finding.id));
    }
  });

  it('leaves alone boxes that are off, harmless, or locked', async () => {
    const page = await loadFixture('prechecked');
    const flagged = detectIn(page.doc).findings.map((f) => f.elementSelector);
    for (const id of ['#giftwrap', '#remember', '#standard']) expect(flagged).not.toContain(id);
  });

  it('does not flag a box the user ticked themselves', async () => {
    const page = await loadFixture('prechecked');
    const env = new DefaultDetectorEnv();
    const giftwrap = page.doc.querySelector<HTMLInputElement>('#giftwrap')!;
    giftwrap.checked = true;
    // Ticked, label says "add-on": flagged until we know the user did it.
    expect(detectIn(page.doc, env).findings.map((f) => f.elementSelector)).toContain('#giftwrap');
    env.markTouched(giftwrap);
    expect(detectIn(page.doc, env).findings.map((f) => f.elementSelector)).not.toContain('#giftwrap');
  });
});

describe('pre-checked box fix', () => {
  it('unticks a native checkbox, highlights its label, and undo ticks it again', async () => {
    const page = await loadFixture('prechecked');
    const { env, findings } = detectIn(page.doc);
    const box = env.elementFor(findings[0]!.id) as HTMLInputElement;
    const label = page.doc.querySelector<HTMLElement>('label[for="insurance"]')!;

    const undo = applyFix(box, findings[0]!.fix!);
    expect(undo).not.toBeNull();
    expect(box.checked).toBe(false);
    expect(box.getAttribute(ATTR_FIXED)).toBe('uncheck');
    expect(label.style.outlineStyle).toBe('dashed');
    expect(detectIn(page.doc).findings.map((f) => f.elementSelector)).not.toContain('#insurance');

    undo?.();
    expect(box.checked).toBe(true);
    expect(box.hasAttribute(ATTR_FIXED)).toBe(false);
    expect(label.style.outlineStyle).toBe('');
  });

  it('switches off an ARIA toggle through the page’s own click handler', async () => {
    const page = await loadFixture('prechecked');
    const toggle = page.doc.querySelector('#priority')!;
    const undo = applyFix(toggle, { kind: 'uncheck', label: 'x' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    undo?.();
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('unticks a visually hidden checkbox behind a custom label', async () => {
    const page = await loadFixture('prechecked');
    const box = page.doc.querySelector<HTMLInputElement>('#autoship')!;
    const undo = applyFix(box, { kind: 'uncheck', label: 'x' });
    expect(box.checked).toBe(false);
    undo?.();
    expect(box.checked).toBe(true);
  });

  it('has nothing to do on a box that is already off', async () => {
    const page = await loadFixture('prechecked');
    const box = page.doc.querySelector('#giftwrap')!;
    expect(applyFix(box, { kind: 'uncheck', label: 'x' })).toBeNull();
  });
});
