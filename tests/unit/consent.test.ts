import { afterEach, describe, expect, it } from 'vitest';
import { compareChoices, createConsentDetector, looksLikeButton } from '@/detectors/consent';
import { DefaultDetectorEnv } from '@/detectors/env';
import { applyFix } from '@/fixes';
import { emptySiteOverride, loadRules } from '@/rules';
import { loadFixture, removeAllFixtures, removeSandboxes, sandbox } from './helpers/fixture';

const rules = loadRules().consent;

afterEach(() => {
  removeAllFixtures();
  removeSandboxes();
});

function detectIn(doc: Document, env = new DefaultDetectorEnv()) {
  return { env, findings: createConsentDetector(rules, env).detect(doc) };
}

interface DialogOptions {
  text?: string;
  accept?: { label?: string; style?: string } | null;
  reject?: { label?: string; style?: string; tag?: 'button' | 'a' } | null;
  extra?: string;
  role?: string | null;
  className?: string;
}

const BUTTON = 'padding: 12px 24px; border: 2px solid #111; border-radius: 8px; background: #111; color: #fff; font: 16px sans-serif;';

/** A consent dialog on a white page, with whatever accept/reject controls are asked for. */
function dialog(options: DialogOptions = {}): HTMLElement {
  const box = sandbox((container) => {
    container.style.cssText = 'background: #ffffff; padding: 20px;';
    const el = document.createElement('div');
    el.id = 'dlg';
    if (options.role !== null) el.setAttribute('role', options.role ?? 'dialog');
    if (options.className) el.className = options.className;
    const p = document.createElement('p');
    p.textContent = options.text ?? 'We use cookies to personalise content. Do you consent?';
    el.append(p);

    if (options.accept !== null) {
      const accept = document.createElement('button');
      accept.id = 'yes';
      accept.textContent = options.accept?.label ?? 'Accept all';
      accept.style.cssText = options.accept?.style ?? BUTTON;
      el.append(accept);
    }
    if (options.reject !== null) {
      const reject = document.createElement(options.reject?.tag ?? 'button');
      reject.id = 'no';
      if (reject.localName === 'a') reject.setAttribute('href', '#');
      reject.textContent = options.reject?.label ?? 'Reject all';
      reject.style.cssText = options.reject?.style ?? BUTTON;
      el.append(' ', reject);
    }
    if (options.extra) {
      const extra = document.createElement('button');
      extra.id = 'extra';
      extra.textContent = options.extra;
      extra.style.cssText = 'padding: 6px 10px; border: 1px solid #999; background: #fff; color: #333;';
      el.append(' ', extra);
    }
    container.append(el);
  });
  return box.querySelector<HTMLElement>('#dlg')!;
}

describe('consent detector on the specimen page', () => {
  it('flags the link-styled "Reject all" and the bar with no way to refuse', async () => {
    const page = await loadFixture('consent');
    const { findings } = detectIn(page.doc);

    expect(findings.map((f) => f.elementSelector)).toEqual(['#reject', '#cookie-bar']);
    expect(findings[0]).toMatchObject({
      detectorId: 'consent',
      severity: 'medium',
      plainExplanation:
        'Here "yes" is a big button, but "no" is only a plain link. Both choices should look the same.',
      fix: { kind: 'equalize-choice', label: 'Make both choices look the same', referenceSelector: '#accept' },
    });
    expect(findings[1]!.plainExplanation).toBe(
      'This pop-up has a "yes" button but no clear way to say no. You should be able to refuse right here.',
    );
    // Nothing can be restyled when there is no "no" at all.
    expect(findings[1]!.fix).toBeUndefined();
  });

  it('leaves the fair dialog and the plain OK dialog on the clean page alone', async () => {
    const page = await loadFixture('clean');
    expect(detectIn(page.doc).findings).toEqual([]);
  });
});

describe('what counts as lopsided', () => {
  it('accepts two choices of the same size and style', () => {
    dialog();
    expect(detectIn(document).findings).toEqual([]);
  });

  it('accepts a quieter outline button for "no" when it is the same size and readable', () => {
    dialog({ reject: { style: 'padding: 12px 24px; border: 2px solid #111; border-radius: 8px; background: #fff; color: #111; font: 16px sans-serif;' } });
    expect(detectIn(document).findings).toEqual([]);
  });

  it('flags "no" as a plain link next to a "yes" button', () => {
    dialog({ reject: { tag: 'a', style: 'font: 16px sans-serif; color: #111;' } });
    const { findings } = detectIn(document);
    expect(findings.map((f) => f.elementSelector)).toEqual(['#no']);
    expect(findings[0]!.plainExplanation).toContain('only a plain link');
  });

  it('does not call it lopsided when both choices are plain links', () => {
    const link = 'font: 16px sans-serif; color: #111; background: none; border: 0; padding: 0;';
    dialog({ accept: { style: link }, reject: { style: link } });
    expect(detectIn(document).findings).toEqual([]);
  });

  it('flags a "no" button under half the size of "yes"', () => {
    dialog({ reject: { style: 'padding: 2px 6px; border: 1px solid #111; background: #111; color: #fff; font: 10px sans-serif;' } });
    const { findings } = detectIn(document);
    expect(findings[0]!.plainExplanation).toContain('much smaller');
  });

  it('flags a "no" button that is much fainter than "yes"', () => {
    dialog({ reject: { style: 'padding: 12px 24px; border: 2px solid #e5e7eb; border-radius: 8px; background: #f3f4f6; color: #cfd3da; font: 16px sans-serif;' } });
    const { findings } = detectIn(document);
    expect(findings[0]!.plainExplanation).toContain('much fainter');
  });

  it('flags a dialog that offers "yes" and settings but no "no"', () => {
    dialog({ reject: null, extra: 'Manage options' });
    const { findings } = detectIn(document);
    expect(findings.map((f) => f.elementSelector)).toEqual(['#dlg']);
    expect(findings[0]!.fix).toBeUndefined();
  });

  it('ignores a hidden "no": only what is on the first screen counts', () => {
    dialog({ reject: { style: 'display: none;' } });
    expect(detectIn(document).findings.map((f) => f.elementSelector)).toEqual(['#dlg']);
  });

  it.each(['Accept all cookies', 'I agree', 'Allow all', 'OK', 'Got it', 'Accept & continue', 'Yes, I agree', '✓ Accept »'])(
    'reads "%s" as yes',
    (label) => {
      dialog({ accept: { label }, reject: null });
      expect(detectIn(document).findings).toHaveLength(1);
    },
  );

  it.each(['Reject all', 'Decline', 'Deny', 'Only necessary cookies', 'Necessary only', 'No thanks', 'Reject non-essential cookies', 'Continue without accepting'])(
    'reads "%s" as no',
    (label) => {
      dialog({ reject: { label } });
      // Same style as "yes", so a recognized "no" means nothing to flag.
      expect(detectIn(document).findings).toEqual([]);
    },
  );
});

describe('what is not a consent prompt', () => {
  it('ignores dialogs that are not about consent, however lopsided', () => {
    dialog({
      text: 'Save your changes before leaving?',
      accept: { label: 'OK' },
      reject: { label: 'No thanks', tag: 'a', style: 'font-size: 10px; color: #ccc;' },
    });
    expect(detectIn(document).findings).toEqual([]);
  });

  it('ignores a consent-like dialog with no "yes" control', () => {
    dialog({ accept: null, reject: null, extra: 'Read our cookie policy' });
    expect(detectIn(document).findings).toEqual([]);
  });

  it('ignores cookie wording outside any dialog or banner', () => {
    dialog({ role: null, reject: null });
    expect(detectIn(document).findings).toEqual([]);
  });

  it('recognizes common cookie-banner containers even without a dialog role', () => {
    dialog({ role: null, className: 'cookie-banner', text: 'We like biscuits.', reject: null });
    expect(detectIn(document).findings.map((f) => f.elementSelector)).toEqual(['#dlg']);
  });
});

describe('per-site overrides', () => {
  it('uses site selectors to find the dialog and its choices', () => {
    const el = dialog({
      role: null,
      text: 'Before you continue.',
      accept: { label: 'Sounds great' },
      reject: { label: 'Nope', tag: 'a', style: 'font-size: 10px; color: #ccc;' },
    });
    expect(el).not.toBeNull();
    // Unknown container, unusual captions: nothing found without help.
    expect(detectIn(document).findings).toEqual([]);

    const site = emptySiteOverride();
    site.consent = { dialogSelectors: ['#dlg'], acceptSelectors: ['#yes'], rejectSelectors: ['#no'] };
    const { findings } = detectIn(document, new DefaultDetectorEnv({ site }));
    expect(findings.map((f) => f.elementSelector)).toEqual(['#no']);
  });
});

describe('button look', () => {
  it('tells a filled or outlined control from a bare text link', () => {
    const box = sandbox((container) => {
      container.style.background = '#ffffff';
      const make = (id: string, style: string) => {
        const el = document.createElement('a');
        el.id = id;
        el.href = '#';
        el.textContent = id;
        el.style.cssText = style;
        container.append(el);
      };
      make('filled', 'background: #2563eb; color: #fff; padding: 8px;');
      make('outlined', 'border: 1px solid #111; padding: 8px;');
      make('gradient', 'background: linear-gradient(#fff, #eee); padding: 8px;');
      make('bare', 'color: #2563eb;');
      make('underlined', 'border-bottom: 1px solid #2563eb;');
      make('same-as-page', 'background: #ffffff; padding: 8px;');
    });
    const looks = (id: string) => looksLikeButton(box.querySelector(`#${id}`)!);
    expect(looks('filled')).toBe(true);
    expect(looks('outlined')).toBe(true);
    expect(looks('gradient')).toBe(true);
    expect(looks('bare')).toBe(false);
    expect(looks('underlined')).toBe(false);
    expect(looks('same-as-page')).toBe(false);
  });
});

describe('equalize fix', () => {
  it('makes "no" look like "yes", clears the finding, and can be undone', async () => {
    const page = await loadFixture('consent');
    const { env, findings } = detectIn(page.doc);
    const reject = env.elementFor(findings[0]!.id) as HTMLElement;
    const accept = page.doc.querySelector<HTMLElement>('#accept')!;
    const view = page.doc.defaultView!;
    const before = reject.outerHTML;

    const undo = applyFix(reject, findings[0]!.fix!);
    const yes = view.getComputedStyle(accept);
    const no = view.getComputedStyle(reject);
    for (const property of ['backgroundColor', 'color', 'fontSize', 'fontWeight', 'paddingTop', 'borderTopLeftRadius'] as const) {
      expect(no[property], property).toBe(yes[property]);
    }
    const yesRect = accept.getBoundingClientRect();
    const noRect = reject.getBoundingClientRect();
    expect(noRect.width * noRect.height).toBeGreaterThanOrEqual(yesRect.width * yesRect.height - 1);
    expect(compareChoices(accept, reject, rules)).toBeNull();
    expect(detectIn(page.doc).findings.map((f) => f.elementSelector)).toEqual(['#cookie-bar']);

    undo?.();
    expect(reject.outerHTML).toBe(before);
    expect(detectIn(page.doc).findings.map((f) => f.elementSelector)).toEqual(['#reject', '#cookie-bar']);
  });

  it('does nothing when the reference control is gone', () => {
    const el = dialog();
    const reject = el.querySelector('#no')!;
    expect(applyFix(reject, { kind: 'equalize-choice', label: 'x', referenceSelector: '#not-there' })).toBeNull();
  });
});
