import { describe, expect, it } from 'vitest';
import { PRODUCT_NAME } from '@/brand';
import {
  bundledRawRules,
  compileRules,
  detectorMetas,
  explain,
  loadRules,
  resolveSiteOverride,
  RuleError,
  type RawRules,
} from '@/rules';

/** The bundled rules with one file changed. */
function withFile(key: keyof RawRules, change: (file: Record<string, unknown>) => Record<string, unknown>): RawRules {
  const raw = bundledRawRules();
  return { ...raw, [key]: change(structuredClone(raw[key]) as Record<string, unknown>) };
}

function errorOf(run: () => unknown): RuleError {
  try {
    run();
  } catch (error) {
    if (error instanceof RuleError) return error;
    throw error;
  }
  throw new Error('expected a RuleError');
}

describe('rules loader', () => {
  it('loads and compiles the bundled rule files', () => {
    const rules = loadRules();
    expect(rules.confirmshaming.shamePatterns.length).toBeGreaterThan(5);
    expect(rules.confirmshaming.shamePatterns.every((p) => p instanceof RegExp && p.flags.includes('i'))).toBe(true);
    expect(rules.prechecked.labelKeywords.length).toBeGreaterThanOrEqual(7);
    expect(rules.engine.debounceMs).toBeGreaterThan(0);
    expect(loadRules()).toBe(rules); // compiled once
  });

  it('gives every detector a title, a one-line summary, a severity and a default explanation', () => {
    const metas = detectorMetas(loadRules());
    expect(metas.length).toBeGreaterThanOrEqual(2);
    for (const meta of metas) {
      expect(meta.title.length).toBeGreaterThan(3);
      expect(meta.summary.length).toBeGreaterThan(10);
      expect(['low', 'medium', 'high']).toContain(meta.severity);
      expect(meta.explanations.default).toBeTruthy();
    }
  });

  it('names the file and the path when a regular expression is broken', () => {
    const error = errorOf(() =>
      compileRules(withFile('confirmshaming', (f) => ({ ...f, shamePatterns: ['\\bi hate\\b', '(unclosed'] }))),
    );
    expect(error.file).toBe('confirmshaming.json');
    expect(error.path).toBe('shamePatterns[1]');
    expect(error.message).toContain('not a valid regular expression');
  });

  it('rejects a missing field, a wrong type, and an out-of-range number', () => {
    const missing = errorOf(() =>
      compileRules(withFile('prechecked', ({ labelKeywords: _dropped, ...rest }) => rest)),
    );
    expect(missing.path).toBe('labelKeywords');

    const wrongType = errorOf(() => compileRules(withFile('prechecked', (f) => ({ ...f, title: 42 }))));
    expect(wrongType.path).toBe('title');

    const range = errorOf(() => compileRules(withFile('engine', (f) => ({ ...f, debounceMs: 1 }))));
    expect(range.file).toBe('engine.json');
    expect(range.message).toContain('at least');
  });

  it('rejects a rule file whose id does not match, an unknown severity, and a bad selector', () => {
    expect(errorOf(() => compileRules(withFile('prechecked', (f) => ({ ...f, id: 'confirmshaming' })))).path).toBe('id');
    expect(errorOf(() => compileRules(withFile('prechecked', (f) => ({ ...f, severity: 'scary' })))).path).toBe(
      'severity',
    );
    expect(
      errorOf(() => compileRules(withFile('confirmshaming', (f) => ({ ...f, clickableSelector: 'a[[' })))).path,
    ).toBe('clickableSelector');
  });

  it('requires a default explanation', () => {
    const error = errorOf(() =>
      compileRules(withFile('confirmshaming', (f) => ({ ...f, explanations: { other: 'Something.' } }))),
    );
    expect(error.path).toBe('explanations.default');
  });

  it('fills {product} and other placeholders in explanations', () => {
    const rules = compileRules(
      withFile('confirmshaming', (f) => ({
        ...f,
        explanations: { default: '{product} saw {count} of these.' },
      })),
    );
    expect(explain(rules.confirmshaming, 'default', { count: 3 })).toBe(`${PRODUCT_NAME} saw 3 of these.`);
    // An unknown key falls back to the default text.
    expect(explain(rules.confirmshaming, 'nope', { count: 1 })).toBe(`${PRODUCT_NAME} saw 1 of these.`);
  });
});

describe('per-site overrides', () => {
  const rules = compileRules(
    withFile('siteOverrides', () => ({
      sites: {
        'example.com': {
          disableDetectors: ['scarcity'],
          ignoreSelectors: ['.real-countdown'],
          consent: { dialogSelectors: ['#cmp'], rejectSelectors: ['#cmp .no'] },
        },
        'shop.example.com': { ignoreSelectors: ['#loyalty-box'] },
      },
    })),
  );

  it('applies a site entry to the site and its subdomains, merged', () => {
    expect(resolveSiteOverride(rules, 'example.com')).toEqual({
      disableDetectors: ['scarcity'],
      ignoreSelectors: ['.real-countdown'],
      consent: { dialogSelectors: ['#cmp'], acceptSelectors: [], rejectSelectors: ['#cmp .no'] },
    });
    expect(resolveSiteOverride(rules, 'SHOP.example.com').ignoreSelectors).toEqual(['.real-countdown', '#loyalty-box']);
  });

  it('does not leak to other sites, including look-alike names', () => {
    for (const host of ['other.com', 'notexample.com', 'example.com.evil.test']) {
      expect(resolveSiteOverride(rules, host)).toEqual({
        disableDetectors: [],
        ignoreSelectors: [],
        consent: { dialogSelectors: [], acceptSelectors: [], rejectSelectors: [] },
      });
    }
  });

  it('rejects unknown detector ids, bad hostnames and bad selectors', () => {
    const bad = (site: Record<string, unknown>, host = 'example.com') =>
      errorOf(() => compileRules(withFile('siteOverrides', () => ({ sites: { [host]: site } }))));
    expect(bad({ disableDetectors: ['nope'] }).path).toBe('sites.example.com.disableDetectors[0]');
    expect(bad({}, 'Example.COM').path).toBe('sites.Example.COM');
    expect(bad({ ignoreSelectors: ['a[['] }).path).toBe('sites.example.com.ignoreSelectors[0]');
  });
});
