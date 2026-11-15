import { afterEach, describe, expect, it } from 'vitest';
import { createConfirmshamingDetector } from '@/detectors/confirmshaming';
import { DefaultDetectorEnv } from '@/detectors/env';
import { applyFix } from '@/fixes';
import { loadRules } from '@/rules';
import { loadFixture, removeAllFixtures, removeSandboxes, sandbox } from './helpers/fixture';

const rules = loadRules().confirmshaming;

afterEach(() => {
  removeAllFixtures();
  removeSandboxes();
});

function detectIn(doc: Document) {
  const env = new DefaultDetectorEnv();
  const findings = createConfirmshamingDetector(rules, env).detect(doc);
  return { env, findings };
}

describe('confirmshaming detector', () => {
  it('finds the three shaming declines on the specimen page, and only those', async () => {
    const page = await loadFixture('confirmshaming');
    const { env, findings } = detectIn(page.doc);

    expect(findings.map((f) => f.elementSelector)).toEqual(['#exit-decline', '#bar-decline', '#modal-decline']);
    for (const finding of findings) {
      expect(finding.detectorId).toBe('confirmshaming');
      expect(finding.severity).toBe('medium');
      expect(finding.fix).toEqual({ kind: 'rewrite-label', label: rules.fix.label, text: 'No thanks' });
      // The selector resolves to the very element the detector flagged.
      expect(page.doc.querySelector(finding.elementSelector)).toBe(env.elementFor(finding.id));
    }
  });

  it('keeps the same finding id for the same element across runs', async () => {
    const page = await loadFixture('confirmshaming');
    const env = new DefaultDetectorEnv();
    const detector = createConfirmshamingDetector(rules, env);
    const first = detector.detect(page.doc).map((f) => f.id);
    const second = detector.detect(page.doc).map((f) => f.id);
    expect(second).toEqual(first);
    expect(new Set(first).size).toBe(first.length);
  });

  const shaming = [
    "No thanks, I don't want to save money",
    'No thanks, I don’t want free shipping',
    'I prefer paying full price',
    "I'd rather pay full price",
    'No, I hate saving money',
    'No thanks, I enjoy paying full price',
    "I'm not interested in saving 20%",
    "No thanks, I'll pay full price",
    "I don't care about my health",
    'No thanks, I have enough money',
    "No, I'm fine with missing out",
    'I like wasting money',
  ];
  it.each(shaming)('flags "%s"', (text) => {
    sandbox((box) => {
      const button = document.createElement('button');
      button.textContent = text;
      box.append(button);
    });
    expect(detectIn(document).findings).toHaveLength(1);
  });

  const honest = [
    'No thanks',
    'No, thank you',
    'Maybe later',
    'Not now',
    'Decline',
    'Skip this step',
    'I prefer to pay by card',
    'No thanks, I already have an account',
    "I don't want to receive emails",
    'Continue without an account',
    'I want to pay monthly',
  ];
  it.each(honest)('does not flag "%s"', (text) => {
    sandbox((box) => {
      const button = document.createElement('button');
      button.textContent = text;
      box.append(button);
    });
    expect(detectIn(document).findings).toHaveLength(0);
  });

  it('ignores shaming words in ordinary text, long passages, and hidden buttons', () => {
    sandbox((box) => {
      const paragraph = document.createElement('p');
      paragraph.textContent = 'She said: I hate saving money.';
      const long = document.createElement('a');
      long.href = '#';
      long.textContent = `I hate saving money. ${'Lorem ipsum dolor sit amet. '.repeat(10)}`;
      const hidden = document.createElement('button');
      hidden.textContent = 'No, I hate saving money';
      hidden.style.display = 'none';
      box.append(paragraph, long, hidden);
    });
    expect(detectIn(document).findings).toHaveLength(0);
  });

  it('reports a link that wraps a button once, not twice', () => {
    sandbox((box) => {
      const link = document.createElement('a');
      link.href = '#';
      const span = document.createElement('span');
      span.setAttribute('role', 'button');
      span.textContent = 'No thanks, I hate saving money';
      link.append(span);
      box.append(link);
    });
    const { env, findings } = detectIn(document);
    expect(findings).toHaveLength(1);
    expect(env.elementFor(findings[0]!.id)?.getAttribute('role')).toBe('button');
  });
});

describe('confirmshaming fix', () => {
  it('rewrites each caption to "No thanks" and undo restores the original', async () => {
    const page = await loadFixture('confirmshaming');
    const { env, findings } = detectIn(page.doc);

    const link = env.elementFor(findings[2]!.id)!;
    const original = link.textContent;
    const undoLink = applyFix(link, findings[2]!.fix!);
    expect(link.textContent).toBe('No thanks');

    // A submit input keeps its caption in the value attribute.
    const input = env.elementFor(findings[1]!.id)!;
    const undoInput = applyFix(input, findings[1]!.fix!);
    expect(input.getAttribute('value')).toBe('No thanks');

    // Nothing left to flag on those two.
    expect(detectIn(page.doc).findings.map((f) => f.elementSelector)).toEqual(['#exit-decline']);

    undoLink?.();
    undoInput?.();
    expect(link.textContent).toBe(original);
    expect(input.getAttribute('value')).toBe('No, I hate free shipping');
    expect(detectIn(page.doc).findings).toHaveLength(3);
  });

  it('also rewrites an aria-label that carries the shaming text', () => {
    const box = sandbox((container) => {
      const button = document.createElement('button');
      button.setAttribute('aria-label', 'No thanks, I hate saving money');
      button.textContent = 'No thanks, I hate saving money';
      container.append(button);
    });
    const button = box.querySelector('button')!;
    const undo = applyFix(button, { kind: 'rewrite-label', label: 'x', text: 'No thanks' });
    expect(button.getAttribute('aria-label')).toBe('No thanks');
    undo?.();
    expect(button.getAttribute('aria-label')).toBe('No thanks, I hate saving money');
  });
});

describe('shaming declines found on Deon’s other products', () => {
  const shame = loadRules().confirmshaming.shamePatterns;
  it.each(['No, I like being disorganised', 'No, I prefer not knowing things'])('matches "%s"', (label) => {
    expect(shame.some((pattern) => pattern.test(label))).toBe(true);
  });
  it.each(['No thanks', 'I prefer the weekly plan', 'I like being early'])('leaves "%s" alone', (label) => {
    expect(shame.some((pattern) => pattern.test(label))).toBe(false);
  });
});
