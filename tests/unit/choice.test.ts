import { afterEach, describe, expect, it } from 'vitest';
import { createChoiceDetector } from '@/detectors/choice';
import { createDetectors, DefaultDetectorEnv, runDetectors } from '@/detectors';
import { applyFix } from '@/fixes';
import { textContrast } from '@/lib/color';
import { loadRules } from '@/rules';
import { loadFixture, removeAllFixtures, removeSandboxes, sandbox } from './helpers/fixture';

const rules = loadRules().choice;

afterEach(() => {
  removeAllFixtures();
  removeSandboxes();
});

function detectIn(doc: Document, env = new DefaultDetectorEnv()) {
  return { env, findings: createChoiceDetector(rules, env).detect(doc) };
}

const YES = 'padding: 14px 28px; border: 0; border-radius: 8px; background: #111; color: #fff; font: 700 18px sans-serif;';

/** A white box with a prominent button and whatever sits next to it. */
function pair(build: (box: HTMLElement) => void, text = 'Add cover to this order?'): Document {
  const box = sandbox((container) => {
    container.style.cssText = 'background: #ffffff; padding: 20px; font: 16px sans-serif;';
    const group = document.createElement('div');
    const p = document.createElement('p');
    p.textContent = text;
    const yes = document.createElement('button');
    yes.id = 'yes';
    yes.textContent = 'Add cover';
    yes.style.cssText = YES;
    group.append(p, yes, ' ');
    build(group);
    container.append(group);
  });
  return box.ownerDocument;
}

function link(label: string, style: string, tag: 'a' | 'button' = 'a'): HTMLElement {
  const el = document.createElement(tag);
  el.id = 'no';
  if (tag === 'a') el.setAttribute('href', '#');
  el.textContent = label;
  el.style.cssText = style;
  return el;
}

describe('lopsided choice detector on the specimen page', () => {
  it('flags the three weak choices and nothing else', async () => {
    const page = await loadFixture('choice');
    const { findings } = detectIn(page.doc);
    expect(findings.map((f) => f.elementSelector).sort()).toEqual(['#cancel-link', '#no-thanks', '#refund-card']);
    expect(findings.every((f) => f.detectorId === 'choice' && f.severity === 'medium')).toBe(true);
    expect(findings.every((f) => f.fix?.kind === 'equalize-choice')).toBe(true);
    const refund = findings.find((f) => f.elementSelector === '#refund-card')!;
    expect(refund.plainExplanation).toContain('another one is made to stand out');
    expect(refund.fix).toMatchObject({ referenceSelector: '#refund-credit' });
  });

  it('is the only detector that reports these three', async () => {
    const page = await loadFixture('choice');
    const all = runDetectors(createDetectors(loadRules(), new DefaultDetectorEnv()), page.doc);
    expect(all.map((f) => `${f.detectorId} ${f.elementSelector}`).sort()).toEqual([
      'choice #cancel-link',
      'choice #no-thanks',
      'choice #refund-card',
    ]);
  });

  it('the fix makes the weak choice readable, and undo leaves no trace', async () => {
    const page = await loadFixture('choice');
    const { findings } = detectIn(page.doc);
    for (const finding of findings) {
      const el = page.doc.querySelector(finding.elementSelector)!;
      const before = el.outerHTML;
      const undo = applyFix(el, finding.fix!)!;
      expect(textContrast(el)!.ratio, finding.elementSelector).toBeGreaterThanOrEqual(4.5);
      expect(detectIn(page.doc).findings.map((f) => f.elementSelector)).not.toContain(finding.elementSelector);
      undo();
      expect(el.outerHTML).toBe(before);
    }
  });
});

describe('a "no" next to a prominent button', () => {
  it.each([
    ['No thanks', 'color: #c8c8c8; font-size: 16px;'],
    ['Maybe later', 'color: #c8c8c8; font-size: 16px;'],
    ['Continue in browser', 'color: #111; font-size: 10px;'],
    ['Cancel membership', 'color: #bbb; font-size: 11px;'],
    ['Continue without cover', 'color: #c0c0c0; font-size: 14px;'],
  ])('flags a pale or tiny "%s"', (label, style) => {
    const doc = pair((box) => box.append(link(label, style)));
    expect(detectIn(doc).findings.map((f) => f.elementSelector)).toEqual(['#no']);
  });

  it('says "smaller" when size is the problem and contrast is fine', () => {
    const doc = pair((box) => box.append(link('No thanks', 'color: #111; font-size: 10px;')));
    expect(detectIn(doc).findings[0]!.plainExplanation).toContain('much smaller text');
  });

  it.each([
    ['a readable link', 'No thanks', 'color: #111; font-size: 16px;', 'a'],
    ['a slightly muted link', 'Not now', 'color: #555; font-size: 14px;', 'a'],
    ['an outlined button', 'No thanks', 'padding: 12px 24px; border: 2px solid #111; background: #fff; color: #111; font: 16px sans-serif;', 'button'],
  ] as const)('leaves %s alone', (_name, label, style, tag) => {
    const doc = pair((box) => box.append(link(label, style, tag)));
    expect(detectIn(doc).findings).toEqual([]);
  });

  it('ignores pale text that is not a way of saying no', () => {
    const doc = pair((box) => box.append(link('Terms and conditions', 'color: #c8c8c8; font-size: 11px;')));
    expect(detectIn(doc).findings).toEqual([]);
  });

  it('ignores a pale "no" with no prominent button near it', () => {
    const box = sandbox((container) => {
      container.style.cssText = 'background: #fff; padding: 20px;';
      container.append(link('No thanks', 'color: #c8c8c8; font-size: 11px;'));
    });
    expect(detectIn(box.ownerDocument).findings).toEqual([]);
  });

  it('ignores a switched-off button', () => {
    const doc = pair((box) => {
      const off = link('Skip', 'color: #c8c8c8; font-size: 16px; border: 0; background: none;', 'button');
      off.setAttribute('disabled', '');
      box.append(off);
    });
    expect(detectIn(doc).findings).toEqual([]);
  });

  it('leaves consent prompts to the consent detector', () => {
    const doc = pair(
      (box) => box.append(link('No thanks', 'color: #c8c8c8; font-size: 11px;')),
      'We use cookies to personalise ads. Do you consent?',
    );
    expect(detectIn(doc).findings).toEqual([]);
  });

  it('never looks inside something the visitor types into', () => {
    const doc = pair((box) => {
      const editable = document.createElement('div');
      editable.setAttribute('contenteditable', 'true');
      editable.append(link('No thanks', 'color: #c8c8c8; font-size: 11px;'));
      box.append(editable);
    });
    expect(detectIn(doc).findings).toEqual([]);
  });
});

describe('one weak option in a set of radio buttons', () => {
  function radios(styles: (string | null)[], extra?: (form: HTMLElement) => void): Document {
    const box = sandbox((container) => {
      container.style.cssText = 'background: #ffffff; padding: 20px; font: 16px sans-serif; color: #111;';
      const form = document.createElement('form');
      styles.forEach((style, index) => {
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'pick';
        input.id = `in${index}`;
        const label = document.createElement('label');
        label.id = `opt${index}`;
        label.setAttribute('for', input.id);
        label.textContent = `Option ${index}`;
        if (style === null) input.disabled = true;
        else label.style.cssText = style;
        form.append(input, label);
      });
      extra?.(form);
      container.append(form);
    });
    return box.ownerDocument;
  }

  it('flags the pale one', () => {
    const { findings } = detectIn(radios(['font-size: 18px; font-weight: 700;', 'color: #c4c4c4; font-size: 16px;']));
    expect(findings.map((f) => f.elementSelector)).toEqual(['#opt1']);
    expect(findings[0]!.fix).toMatchObject({ kind: 'equalize-choice', referenceSelector: '#opt0' });
  });

  it('flags the tiny one', () => {
    const { findings } = detectIn(radios(['font-size: 18px;', 'font-size: 10px;']));
    expect(findings.map((f) => f.elementSelector)).toEqual(['#opt1']);
  });

  it('flags two weak options beside one favourite', () => {
    const weak = 'color: #c4c4c4; font-size: 11px;';
    expect(detectIn(radios(['font-size: 20px;', weak, weak])).findings).toHaveLength(2);
  });

  it('leaves equal options alone, also when they differ a little', () => {
    expect(detectIn(radios(['font-size: 16px;', 'font-size: 16px;'])).findings).toEqual([]);
    expect(detectIn(radios(['font-size: 18px; font-weight: 700;', 'font-size: 15px; color: #444;'])).findings).toEqual([]);
  });

  it('judges an option by its main line, not by its helper text', () => {
    const doc = radios(['font-size: 16px;', 'font-size: 16px;'], (form) => {
      const hint = document.createElement('span');
      hint.textContent = ' takes a little longer';
      hint.style.cssText = 'color: #c4c4c4; font-size: 10px;';
      form.querySelector('#opt1')!.append(hint);
    });
    expect(detectIn(doc).findings).toEqual([]);
  });

  it('ignores an option that is switched off', () => {
    const doc = radios(['font-size: 16px;', 'font-size: 16px;', null], (form) => {
      (form.querySelector('#opt2') as HTMLElement).style.cssText = 'color: #c4c4c4;';
    });
    expect(detectIn(doc).findings).toEqual([]);
  });
});
