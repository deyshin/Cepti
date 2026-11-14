/**
 * Rules loader.
 *
 * Every tunable (regex lists, keyword lists, thresholds, explanation text,
 * per-site overrides) lives in the JSON files next to this module. They are
 * bundled with the extension (MV3: no remote code) and validated here, once,
 * when first used. Code never hard-codes a tunable; it reads `Rules`.
 */
import { PRODUCT_NAME } from '@/brand';
import { fillTemplate } from '@/lib/text';
import { DETECTOR_IDS, type DetectorId, type Severity } from '@/types';
import { RuleReader } from './schema';

import confirmshamingJson from './confirmshaming.json';
import engineJson from './engine.json';
import precheckedJson from './prechecked.json';
import siteOverridesJson from './site-overrides.json';

export { RuleError } from './schema';

const SEVERITIES = ['low', 'medium', 'high'] as const satisfies readonly Severity[];

/** Fields every detector's rule file has. */
export interface DetectorMeta {
  id: DetectorId;
  /** Short name of the problem, shown as the finding's heading. */
  title: string;
  /** One line for the settings list. */
  summary: string;
  severity: Severity;
  /** Plain-language explanations by key. `default` is always present. */
  explanations: Record<string, string>;
}

export interface EngineRules {
  /** Wait this long after the last DOM change before re-running detectors. */
  debounceMs: number;
  /** Never run detectors more often than this. */
  minIntervalMs: number;
  maxFindingsPerDetector: number;
  excerptLength: number;
}

export interface ConfirmshamingRules extends DetectorMeta {
  fix: { label: string; replacement: string };
  clickableSelector: string;
  maxLabelLength: number;
  shamePatterns: RegExp[];
}

export interface PrecheckedRules extends DetectorMeta {
  fix: { label: string };
  controlSelector: string;
  maxLabelLength: number;
  labelKeywords: RegExp[];
}

/** Per-site adjustments, for sites where the generic heuristics need help. */
export interface SiteOverride {
  /** Detectors to switch off on this site. */
  disableDetectors: DetectorId[];
  /** Elements (and everything inside them) that no detector should flag. */
  ignoreSelectors: string[];
  /** Extra selectors for the consent detector. */
  consent: {
    dialogSelectors: string[];
    acceptSelectors: string[];
    rejectSelectors: string[];
  };
}

export interface Rules {
  engine: EngineRules;
  /** Keyed by hostname. A key also applies to its subdomains. */
  siteOverrides: Record<string, SiteOverride>;
  confirmshaming: ConfirmshamingRules;
  prechecked: PrecheckedRules;
}

/** The raw, unvalidated shape: one parsed JSON file per key. */
export type RawRules = Record<keyof Rules, unknown>;

const BUNDLED: RawRules = {
  engine: engineJson,
  siteOverrides: siteOverridesJson,
  confirmshaming: confirmshamingJson,
  prechecked: precheckedJson,
};

/** A copy of the bundled raw rule files. Tests use it to build broken variants. */
export function bundledRawRules(): RawRules {
  return { ...BUNDLED };
}

let cached: Rules | undefined;

/** The bundled rules, validated and compiled. Throws `RuleError` on a bad file. */
export function loadRules(): Rules {
  cached ??= compileRules(BUNDLED);
  return cached;
}

/** Validates and compiles a set of raw rule files. Exported for tests. */
export function compileRules(raw: RawRules): Rules {
  return {
    engine: compileEngine(raw.engine),
    siteOverrides: compileSiteOverrides(raw.siteOverrides),
    confirmshaming: compileConfirmshaming(raw.confirmshaming),
    prechecked: compilePrechecked(raw.prechecked),
  };
}

/** Rule metadata for every detector that has rules, in display order. */
export function detectorMetas(rules: Rules): DetectorMeta[] {
  const byId: Partial<Record<DetectorId, DetectorMeta>> = {
    confirmshaming: rules.confirmshaming,
    prechecked: rules.prechecked,
  };
  return DETECTOR_IDS.flatMap((id) => (byId[id] ? [byId[id]] : []));
}

/** Fills an explanation template. `{product}` is always available. */
export function explain(
  meta: DetectorMeta,
  key = 'default',
  values: Record<string, string | number> = {},
): string {
  const template = meta.explanations[key] ?? meta.explanations.default ?? '';
  return fillTemplate(template, { product: PRODUCT_NAME, ...values });
}

const EMPTY_OVERRIDE: SiteOverride = {
  disableDetectors: [],
  ignoreSelectors: [],
  consent: { dialogSelectors: [], acceptSelectors: [], rejectSelectors: [] },
};

/** Merges every override whose key is `hostname` or one of its parent domains. */
export function resolveSiteOverride(rules: Rules, hostname: string): SiteOverride {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const merged: SiteOverride = {
    disableDetectors: [],
    ignoreSelectors: [],
    consent: { dialogSelectors: [], acceptSelectors: [], rejectSelectors: [] },
  };
  for (const [key, override] of Object.entries(rules.siteOverrides)) {
    if (host !== key && !host.endsWith(`.${key}`)) continue;
    merged.disableDetectors.push(...override.disableDetectors);
    merged.ignoreSelectors.push(...override.ignoreSelectors);
    merged.consent.dialogSelectors.push(...override.consent.dialogSelectors);
    merged.consent.acceptSelectors.push(...override.consent.acceptSelectors);
    merged.consent.rejectSelectors.push(...override.consent.rejectSelectors);
  }
  return merged;
}

export function emptySiteOverride(): SiteOverride {
  return structuredClone(EMPTY_OVERRIDE);
}

// ---------------------------------------------------------------------------
// Compilers: one per rule file.
// ---------------------------------------------------------------------------

function readMeta(r: RuleReader, expectedId: DetectorId): DetectorMeta {
  const id = r.oneOf('id', DETECTOR_IDS);
  if (id !== expectedId) r.fail('id', `must be "${expectedId}"`);
  const explanations = r.obj('explanations').strMap();
  if (!explanations.default) r.fail('explanations.default', 'is missing');
  return {
    id,
    title: r.str('title'),
    summary: r.str('summary'),
    severity: r.oneOf('severity', SEVERITIES),
    explanations,
  };
}

function compileEngine(raw: unknown): EngineRules {
  const r = new RuleReader('engine.json', raw);
  return {
    debounceMs: r.num('debounceMs', { min: 50, max: 10_000 }),
    minIntervalMs: r.num('minIntervalMs', { min: 100, max: 60_000 }),
    maxFindingsPerDetector: r.num('maxFindingsPerDetector', { min: 1, max: 500 }),
    excerptLength: r.num('excerptLength', { min: 20, max: 300 }),
  };
}

function compileSiteOverrides(raw: unknown): Record<string, SiteOverride> {
  const r = new RuleReader('site-overrides.json', raw);
  const sites = r.obj('sites');
  const out: Record<string, SiteOverride> = {};
  for (const host of sites.keys()) {
    if (!/^[a-z0-9.-]+$/.test(host)) sites.fail(host, 'must be a lowercase hostname');
    const site = sites.obj(host);
    const consent = site.optObj('consent');
    out[host] = {
      disableDetectors: site.optStrList('disableDetectors').map((id, index) => {
        if (!DETECTOR_IDS.includes(id as DetectorId)) {
          site.fail(`disableDetectors[${index}]`, `is not a detector id (${DETECTOR_IDS.join(', ')})`);
        }
        return id as DetectorId;
      }),
      ignoreSelectors: site.optSelectorList('ignoreSelectors'),
      consent: {
        dialogSelectors: consent?.optSelectorList('dialogSelectors') ?? [],
        acceptSelectors: consent?.optSelectorList('acceptSelectors') ?? [],
        rejectSelectors: consent?.optSelectorList('rejectSelectors') ?? [],
      },
    };
  }
  return out;
}

function compileConfirmshaming(raw: unknown): ConfirmshamingRules {
  const r = new RuleReader('confirmshaming.json', raw);
  const fix = r.obj('fix');
  return {
    ...readMeta(r, 'confirmshaming'),
    fix: { label: fix.str('label'), replacement: fix.str('replacement') },
    clickableSelector: r.selector('clickableSelector'),
    maxLabelLength: r.num('maxLabelLength', { min: 10, max: 1000 }),
    shamePatterns: r.regexList('shamePatterns'),
  };
}

function compilePrechecked(raw: unknown): PrecheckedRules {
  const r = new RuleReader('prechecked.json', raw);
  return {
    ...readMeta(r, 'prechecked'),
    fix: { label: r.obj('fix').str('label') },
    controlSelector: r.selector('controlSelector'),
    maxLabelLength: r.num('maxLabelLength', { min: 10, max: 2000 }),
    labelKeywords: r.regexList('labelKeywords'),
  };
}
