/**
 * Rules loader.
 *
 * Every tunable (regex lists, keyword lists, thresholds, explanation text,
 * per-site overrides) lives in the JSON files next to this module. They are
 * bundled with the extension (MV3: no remote code) and validated here, once,
 * when first used. Code never hard-codes a tunable; it reads `Rules`.
 */
import { PRODUCT_NAME } from '@/brand';
import { asciiSkeleton, splitHostname } from '@/lib/hostname';
import { fillTemplate } from '@/lib/text';
import { DETECTOR_IDS, type DetectorId, type Severity } from '@/types';
import { RuleReader } from './schema';

import adLabelJson from './ad-label.json';
import autoplayJson from './autoplay.json';
import badgeJson from './badge.json';
import choiceJson from './choice.json';
import confirmshamingJson from './confirmshaming.json';
import consentJson from './consent.json';
import countdownJson from './countdown.json';
import endlessJson from './endless.json';
import engineJson from './engine.json';
import lookalikeJson from './lookalike.json';
import precheckedJson from './prechecked.json';
import reopenJson from './reopen.json';
import reportJson from './report.json';
import renewalTermsJson from './renewal-terms.json';
import scarcityJson from './scarcity.json';
import siteOverridesJson from './site-overrides.json';
import topDomainsJson from './top-domains.json';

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

export interface CountdownRules extends DetectorMeta {
  fix: { label: string; note: string };
  /** Regexes with named groups `d`, `h`, `m`, `s`. `m` and `s` are required. */
  timePatterns: RegExp[];
  maxTextLength: number;
  /** How far up from a text node to look for the element that holds the whole time. */
  maxAncestorDepth: number;
  /** Only flag timers that sit next to sales wording. */
  requireSalesContext: boolean;
  /** How much surrounding text to search for sales wording. */
  contextLength: number;
  /** How much surrounding text counts as the timer's own sentence. */
  nearContextLength: number;
  salesContext: RegExp[];
  /** Wording in the timer's own sentence that marks a harmless timer (resend code, session, media). */
  ignoreContext: RegExp[];
  /** How many times a timer must be seen counting down before it can be flagged. */
  minTicks: number;
  toleranceSeconds: number;
  /** A jump up of at least this many seconds, after counting down, is a loop. */
  loopJumpSeconds: number;
  maxRecordAgeHours: number;
  maxStoredTimers: number;
}

export interface ScarcityClaim {
  /**
   * What the claim counts. `stock` numbers should never go up; `viewers` and
   * `sales` may drift but should not bounce; `phrase` has no number.
   */
  kind: 'stock' | 'viewers' | 'sales' | 'phrase';
  /** May capture the number in a named group `n`. */
  pattern: RegExp;
}

export interface ScarcityRules extends DetectorMeta {
  fix: { label: string; note: string };
  /** Cheap test a text node must pass before the claim patterns are tried. */
  prefilter: RegExp;
  maxTextLength: number;
  maxAncestorDepth: number;
  claims: ScarcityClaim[];
  changing: {
    /** An "only N left" number that goes up is treated as made up. */
    stockIncreaseCounts: boolean;
    /** How many times a number must reverse direction to be treated as made up. */
    minReversals: number;
    windowSeconds: number;
  };
}

export interface RenewalTermsRules extends DetectorMeta {
  fix: { label: string; fontSizePx: number; color: string; background: string };
  /** Cheap test a text node must pass before the term patterns are tried. */
  prefilter: RegExp;
  termPatterns: RegExp[];
  /** Text smaller than this (computed px) is flagged. */
  minFontSizePx: number;
  /** Text with less contrast than this against its background is flagged. */
  minContrast: number;
  /** WCAG's large-text allowance: bigger text may have lower contrast. */
  largeText: { sizePx: number; boldSizePx: number; minContrast: number };
  maxTextLength: number;
  maxAncestorDepth: number;
}

export interface ConsentRules extends DetectorMeta {
  fix: { label: string };
  /** Generic dialogs. These are only judged if their text is about consent. */
  dialogSelector: string;
  /** Containers of well-known consent tools and common cookie-banner names. */
  knownBannerSelectors: string[];
  /** Wording that makes a dialog a consent dialog. */
  consentContext: RegExp[];
  maxDialogTextLength: number;
  choiceSelector: string;
  maxChoiceLength: number;
  /** Tested against the whole caption of each control in the dialog. */
  acceptPatterns: RegExp[];
  rejectPatterns: RegExp[];
  /** "No" smaller than this share of "yes" (by area) is flagged. */
  minAreaRatio: number;
  /** "No" is faint when its contrast is below `minRejectContrast` and below this share of "yes". */
  contrastRatioFactor: number;
  minRejectContrast: number;
}

export interface AdLabelRules extends DetectorMeta {
  fix: { label: string; fontSizePx: number; color: string; background: string };
  prefilter: RegExp;
  /** Tested against the whole text of an element: the ways of saying "this is an advert". */
  labelPatterns: RegExp[];
  minFontSizePx: number;
  minContrast: number;
  largeText: { sizePx: number; boldSizePx: number; minContrast: number };
  maxTextLength: number;
  maxAncestorDepth: number;
}

export interface ReopenRules extends DetectorMeta {
  fix: { label: string; note: string };
  overlaySelector: string;
  /** Things inside a box that a person clicks to answer or close it. */
  controlSelector: string;
  /** A box that returns later than this after being closed is not flagged. */
  withinSeconds: number;
  /** How much of a box's text is used to recognise it when the page builds it anew. */
  keyLength: number;
}

export interface AutoplayRules extends DetectorMeta {
  prefilter: RegExp;
  /** Each has a named group `n`: the seconds left. */
  clockPatterns: RegExp[];
  maxSeconds: number;
  maxTextLength: number;
  maxAncestorDepth: number;
}

export interface EndlessRules extends DetectorMeta {
  /** How many times the page must grow under the visitor before it is flagged. */
  minLoads: number;
  minGrowthPx: number;
  /** Growth only counts if the visitor was this close to the old bottom. */
  nearBottomPx: number;
  /** The list that grows must have at least this many items. */
  minItems: number;
  moreControlSelector: string;
  /** Captions of "load more" controls. If the visitor used one, they asked for more. */
  morePatterns: RegExp[];
}

export interface BadgeRules extends DetectorMeta {
  /** Tested against a text node: a bare count such as "3" or "9+". */
  countPattern: RegExp;
  controlSelector: string;
  /** A count in a box bigger than this is a number, not a badge. */
  maxBadgePx: number;
  withinSeconds: number;
}

/** Limits and redaction rules for "Report this page". Not a detector. */
export interface ReportRules {
  maxNodes: number;
  maxDepth: number;
  maxTextLength: number;
  maxNoteLength: number;
  /** How many saved reports are kept in the browser. The oldest go first. */
  maxStored: number;
  styleProperties: string[];
  /** Attributes copied as they are. Never `value`, `href` or `src`. */
  keptAttributes: string[];
  /** Attributes that hold words: masked or scrubbed like text. */
  textAttributes: string[];
  /** Applied to any words that are kept: emails, card numbers, phone numbers. */
  scrub: { pattern: RegExp; with: string }[];
  /** The recording keeps the last one to two segments of this length. */
  recordingSegmentSeconds: number;
  /** JPEG quality of the optional picture, 1 to 100. */
  screenshotQuality: number;
  /** Attributes in a recording whose query string and fragment are cut off. */
  urlAttributes: string[];
  /** Attributes removed from a recording altogether. */
  droppedAttributes: string[];
}

export interface ChoiceRules extends DetectorMeta {
  fix: { label: string };
  choiceSelector: string;
  /** Used to find the dialog a choice sits in, to leave consent dialogs to the consent detector. */
  dialogSelector: string;
  maxChoiceLength: number;
  /** How far up from a "no" to look for the "yes" it competes with. */
  maxAncestorDepth: number;
  maxGroupTextLength: number;
  maxGroupControls: number;
  /** Wording that hands a group over to the consent detector. */
  skipContext: RegExp[];
  /** Tested against the whole caption of a control: the ways of saying no. */
  declinePatterns: RegExp[];
  /** Pale: contrast below `minContrast` and below `contrastRatioFactor` of the other choice. */
  minContrast: number;
  contrastRatioFactor: number;
  /** Small: text at or below `smallFontPx` and at or below `fontRatio` of the other choice. */
  smallFontPx: number;
  fontRatio: number;
  /** Radio groups with more options than this are not judged. */
  maxOptions: number;
}

/**
 * How a hostname imitates a well-known one:
 * `homograph` uses look-alike letters from another alphabet, `confusable`
 * uses ASCII tricks (paypa1, rnicrosoft), `near` is a typo or two away.
 */
export type LookalikeKind = 'homograph' | 'confusable' | 'near';

export interface LookalikeBrand {
  /** Registrable name, e.g. "paypal". */
  label: string;
  /** Public ending, e.g. "com". */
  tld: string;
  /** The well-known domain, e.g. "paypal.com". */
  domain: string;
  /** The label with ASCII look-alikes collapsed. */
  skeleton: string;
}

export interface LookalikeRules extends DetectorMeta {
  /** Kinds that raise the warning banner. Others are only listed. */
  bannerOn: LookalikeKind[];
  /** Well-known domains. Pages on these are never flagged. */
  topDomains: Set<string>;
  /** One entry per well-known name, prepared for comparison. */
  brands: LookalikeBrand[];
  brandLabels: Set<string>;
  /** Endings that take two labels ("co.uk"). */
  multiPartSuffixes: Set<string>;
  /** Ordered `[from, to]` replacements that collapse ASCII look-alikes. */
  asciiConfusables: [string, string][];
  /** Letters from other alphabets mapped to the Latin letters they imitate. */
  unicodeConfusables: Map<string, string>;
  /** Names shorter than this are not compared at all. */
  minBrandLength: number;
  /** How many typos count as "near", by length of the well-known name. */
  editDistance: { minBrandLength: number; max: number }[];
  nearRequiresSameTld: boolean;
  /** Honest names that happen to be one letter from a famous one ("strike"). */
  nearAllowLabels: Set<string>;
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
  countdown: CountdownRules;
  scarcity: ScarcityRules;
  renewalTerms: RenewalTermsRules;
  consent: ConsentRules;
  choice: ChoiceRules;
  adLabel: AdLabelRules;
  reopen: ReopenRules;
  autoplay: AutoplayRules;
  endless: EndlessRules;
  badge: BadgeRules;
  report: ReportRules;
  lookalike: LookalikeRules;
  /** The bundled list of well-known domains, as written in top-domains.json. */
  topDomains: string[];
}

/** The raw, unvalidated shape: one parsed JSON file per key. */
export type RawRules = Record<keyof Rules, unknown>;

const BUNDLED: RawRules = {
  engine: engineJson,
  siteOverrides: siteOverridesJson,
  confirmshaming: confirmshamingJson,
  prechecked: precheckedJson,
  countdown: countdownJson,
  scarcity: scarcityJson,
  renewalTerms: renewalTermsJson,
  consent: consentJson,
  choice: choiceJson,
  adLabel: adLabelJson,
  reopen: reopenJson,
  autoplay: autoplayJson,
  endless: endlessJson,
  badge: badgeJson,
  report: reportJson,
  lookalike: lookalikeJson,
  topDomains: topDomainsJson,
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
  const topDomains = compileTopDomains(raw.topDomains);
  return {
    topDomains,
    lookalike: compileLookalike(raw.lookalike, topDomains),
    engine: compileEngine(raw.engine),
    siteOverrides: compileSiteOverrides(raw.siteOverrides),
    confirmshaming: compileConfirmshaming(raw.confirmshaming),
    prechecked: compilePrechecked(raw.prechecked),
    countdown: compileCountdown(raw.countdown),
    scarcity: compileScarcity(raw.scarcity),
    renewalTerms: compileRenewalTerms(raw.renewalTerms),
    consent: compileConsent(raw.consent),
    choice: compileChoice(raw.choice),
    adLabel: compileAdLabel(raw.adLabel),
    reopen: compileReopen(raw.reopen),
    autoplay: compileAutoplay(raw.autoplay),
    endless: compileEndless(raw.endless),
    badge: compileBadge(raw.badge),
    report: compileReport(raw.report),
  };
}

/** Rule metadata for every detector, in display order. */
export function detectorMetas(rules: Rules): DetectorMeta[] {
  const byId: Record<DetectorId, DetectorMeta> = {
    confirmshaming: rules.confirmshaming,
    prechecked: rules.prechecked,
    countdown: rules.countdown,
    scarcity: rules.scarcity,
    'renewal-terms': rules.renewalTerms,
    consent: rules.consent,
    choice: rules.choice,
    'ad-label': rules.adLabel,
    reopen: rules.reopen,
    autoplay: rules.autoplay,
    endless: rules.endless,
    badge: rules.badge,
    lookalike: rules.lookalike,
  };
  return DETECTOR_IDS.map((id) => byId[id]);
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

function compileCountdown(raw: unknown): CountdownRules {
  const r = new RuleReader('countdown.json', raw);
  const fix = r.obj('fix');
  const timePatterns = r.regexList('timePatterns');
  timePatterns.forEach((pattern, index) => {
    // Each pattern must be able to yield minutes and seconds.
    for (const group of ['m', 's']) {
      if (!pattern.source.includes(`(?<${group}>`)) {
        r.fail(`timePatterns[${index}]`, `must have a named group "${group}"`);
      }
    }
  });
  return {
    ...readMeta(r, 'countdown'),
    fix: { label: fix.str('label'), note: fix.str('note') },
    timePatterns,
    maxTextLength: r.num('maxTextLength', { min: 5, max: 1000 }),
    maxAncestorDepth: r.num('maxAncestorDepth', { min: 0, max: 8 }),
    requireSalesContext: r.bool('requireSalesContext'),
    contextLength: r.num('contextLength', { min: 20, max: 2000 }),
    nearContextLength: r.num('nearContextLength', { min: 10, max: 2000 }),
    salesContext: r.regexList('salesContext'),
    ignoreContext: r.regexList('ignoreContext', { allowEmpty: true }),
    minTicks: r.num('minTicks', { min: 1, max: 20 }),
    toleranceSeconds: r.num('toleranceSeconds', { min: 0, max: 120 }),
    loopJumpSeconds: r.num('loopJumpSeconds', { min: 1, max: 3600 }),
    maxRecordAgeHours: r.num('maxRecordAgeHours', { min: 1, max: 24 * 30 }),
    maxStoredTimers: r.num('maxStoredTimers', { min: 1, max: 5000 }),
  };
}

const CLAIM_KINDS = ['stock', 'viewers', 'sales', 'phrase'] as const;

function compileScarcity(raw: unknown): ScarcityRules {
  const r = new RuleReader('scarcity.json', raw);
  const fix = r.obj('fix');
  const changing = r.obj('changing');
  return {
    ...readMeta(r, 'scarcity'),
    fix: { label: fix.str('label'), note: fix.str('note') },
    prefilter: r.regex('prefilter'),
    maxTextLength: r.num('maxTextLength', { min: 5, max: 1000 }),
    maxAncestorDepth: r.num('maxAncestorDepth', { min: 0, max: 8 }),
    claims: r.objList('claims').map((claim) => {
      const kind = claim.oneOf('kind', CLAIM_KINDS);
      const pattern = claim.regex('pattern');
      if (kind !== 'phrase' && !pattern.source.includes('(?<n>')) {
        claim.fail('pattern', `must capture the number in a named group "n" (kind is "${kind}")`);
      }
      return { kind, pattern };
    }),
    changing: {
      stockIncreaseCounts: changing.bool('stockIncreaseCounts'),
      minReversals: changing.num('minReversals', { min: 1, max: 20 }),
      windowSeconds: changing.num('windowSeconds', { min: 5, max: 86_400 }),
    },
  };
}

function compileRenewalTerms(raw: unknown): RenewalTermsRules {
  const r = new RuleReader('renewal-terms.json', raw);
  const fix = r.obj('fix');
  const large = r.obj('largeText');
  return {
    ...readMeta(r, 'renewal-terms'),
    fix: {
      label: fix.str('label'),
      fontSizePx: fix.num('fontSizePx', { min: 12, max: 40 }),
      color: fix.str('color'),
      background: fix.str('background'),
    },
    prefilter: r.regex('prefilter'),
    termPatterns: r.regexList('termPatterns'),
    minFontSizePx: r.num('minFontSizePx', { min: 6, max: 30 }),
    minContrast: r.num('minContrast', { min: 1, max: 21 }),
    largeText: {
      sizePx: large.num('sizePx', { min: 10, max: 100 }),
      boldSizePx: large.num('boldSizePx', { min: 10, max: 100 }),
      minContrast: large.num('minContrast', { min: 1, max: 21 }),
    },
    maxTextLength: r.num('maxTextLength', { min: 20, max: 5000 }),
    maxAncestorDepth: r.num('maxAncestorDepth', { min: 0, max: 8 }),
  };
}

function compileConsent(raw: unknown): ConsentRules {
  const r = new RuleReader('consent.json', raw);
  return {
    ...readMeta(r, 'consent'),
    fix: { label: r.obj('fix').str('label') },
    dialogSelector: r.selector('dialogSelector'),
    knownBannerSelectors: r.selectorList('knownBannerSelectors'),
    consentContext: r.regexList('consentContext'),
    maxDialogTextLength: r.num('maxDialogTextLength', { min: 100, max: 100_000 }),
    choiceSelector: r.selector('choiceSelector'),
    maxChoiceLength: r.num('maxChoiceLength', { min: 5, max: 300 }),
    acceptPatterns: r.regexList('acceptPatterns'),
    rejectPatterns: r.regexList('rejectPatterns'),
    minAreaRatio: r.num('minAreaRatio', { min: 0.05, max: 1 }),
    contrastRatioFactor: r.num('contrastRatioFactor', { min: 0.05, max: 1 }),
    minRejectContrast: r.num('minRejectContrast', { min: 1, max: 21 }),
  };
}

function compileTopDomains(raw: unknown): string[] {
  const r = new RuleReader('top-domains.json', raw);
  const domains = r.strList('domains');
  domains.forEach((domain, index) => {
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) {
      r.fail(`domains[${index}]`, 'must be a lowercase domain like "example.com"');
    }
  });
  return domains;
}

function compileAdLabel(raw: unknown): AdLabelRules {
  const r = new RuleReader('ad-label.json', raw);
  const fix = r.obj('fix');
  const large = r.obj('largeText');
  return {
    ...readMeta(r, 'ad-label'),
    fix: {
      label: fix.str('label'),
      fontSizePx: fix.num('fontSizePx', { min: 12, max: 40 }),
      color: fix.str('color'),
      background: fix.str('background'),
    },
    prefilter: r.regex('prefilter'),
    labelPatterns: r.regexList('labelPatterns'),
    minFontSizePx: r.num('minFontSizePx', { min: 6, max: 30 }),
    minContrast: r.num('minContrast', { min: 1, max: 21 }),
    largeText: {
      sizePx: large.num('sizePx', { min: 10, max: 100 }),
      boldSizePx: large.num('boldSizePx', { min: 10, max: 100 }),
      minContrast: large.num('minContrast', { min: 1, max: 21 }),
    },
    maxTextLength: r.num('maxTextLength', { min: 10, max: 500 }),
    maxAncestorDepth: r.num('maxAncestorDepth', { min: 0, max: 8 }),
  };
}

function compileReopen(raw: unknown): ReopenRules {
  const r = new RuleReader('reopen.json', raw);
  const fix = r.obj('fix');
  return {
    ...readMeta(r, 'reopen'),
    fix: { label: fix.str('label'), note: fix.str('note') },
    overlaySelector: r.selector('overlaySelector'),
    controlSelector: r.selector('controlSelector'),
    withinSeconds: r.num('withinSeconds', { min: 1, max: 3600 }),
    keyLength: r.num('keyLength', { min: 10, max: 1000 }),
  };
}

function compileAutoplay(raw: unknown): AutoplayRules {
  const r = new RuleReader('autoplay.json', raw);
  const clockPatterns = r.regexList('clockPatterns');
  clockPatterns.forEach((pattern, index) => {
    if (!pattern.source.includes('(?<n>')) r.fail(`clockPatterns[${index}]`, 'needs a named group "n" for the seconds');
  });
  return {
    ...readMeta(r, 'autoplay'),
    prefilter: r.regex('prefilter'),
    clockPatterns,
    maxSeconds: r.num('maxSeconds', { min: 1, max: 3600 }),
    maxTextLength: r.num('maxTextLength', { min: 10, max: 2000 }),
    maxAncestorDepth: r.num('maxAncestorDepth', { min: 0, max: 8 }),
  };
}

function compileEndless(raw: unknown): EndlessRules {
  const r = new RuleReader('endless.json', raw);
  return {
    ...readMeta(r, 'endless'),
    minLoads: r.num('minLoads', { min: 2, max: 50 }),
    minGrowthPx: r.num('minGrowthPx', { min: 20, max: 10_000 }),
    nearBottomPx: r.num('nearBottomPx', { min: 0, max: 20_000 }),
    minItems: r.num('minItems', { min: 2, max: 1000 }),
    moreControlSelector: r.selector('moreControlSelector'),
    morePatterns: r.regexList('morePatterns'),
  };
}

function compileBadge(raw: unknown): BadgeRules {
  const r = new RuleReader('badge.json', raw);
  return {
    ...readMeta(r, 'badge'),
    countPattern: r.regex('countPattern'),
    controlSelector: r.selector('controlSelector'),
    maxBadgePx: r.num('maxBadgePx', { min: 8, max: 200 }),
    withinSeconds: r.num('withinSeconds', { min: 1, max: 3600 }),
  };
}

function compileReport(raw: unknown): ReportRules {
  const r = new RuleReader('report.json', raw);
  return {
    maxNodes: r.num('maxNodes', { min: 10, max: 2000 }),
    maxDepth: r.num('maxDepth', { min: 1, max: 30 }),
    maxTextLength: r.num('maxTextLength', { min: 20, max: 5000 }),
    maxNoteLength: r.num('maxNoteLength', { min: 50, max: 10_000 }),
    maxStored: r.num('maxStored', { min: 1, max: 200 }),
    styleProperties: r.strList('styleProperties'),
    keptAttributes: r.strList('keptAttributes'),
    textAttributes: r.strList('textAttributes'),
    recordingSegmentSeconds: r.num('recordingSegmentSeconds', { min: 5, max: 300 }),
    screenshotQuality: r.num('screenshotQuality', { min: 1, max: 100 }),
    urlAttributes: r.strList('urlAttributes'),
    droppedAttributes: r.strList('droppedAttributes'),
    scrub: r.objList('scrub').map((entry) => ({
      pattern: new RegExp(entry.regex('pattern').source, 'g'),
      with: entry.str('with'),
    })),
  };
}

function compileChoice(raw: unknown): ChoiceRules {
  const r = new RuleReader('choice.json', raw);
  return {
    ...readMeta(r, 'choice'),
    fix: { label: r.obj('fix').str('label') },
    choiceSelector: r.selector('choiceSelector'),
    dialogSelector: r.selector('dialogSelector'),
    maxChoiceLength: r.num('maxChoiceLength', { min: 5, max: 300 }),
    maxAncestorDepth: r.num('maxAncestorDepth', { min: 1, max: 10 }),
    maxGroupTextLength: r.num('maxGroupTextLength', { min: 50, max: 10_000 }),
    maxGroupControls: r.num('maxGroupControls', { min: 1, max: 20 }),
    skipContext: r.regexList('skipContext'),
    declinePatterns: r.regexList('declinePatterns'),
    minContrast: r.num('minContrast', { min: 1, max: 21 }),
    contrastRatioFactor: r.num('contrastRatioFactor', { min: 0.05, max: 1 }),
    smallFontPx: r.num('smallFontPx', { min: 6, max: 20 }),
    fontRatio: r.num('fontRatio', { min: 0.1, max: 1 }),
    maxOptions: r.num('maxOptions', { min: 2, max: 20 }),
  };
}

const LOOKALIKE_KINDS = ['homograph', 'confusable', 'near'] as const;

function compileLookalike(raw: unknown, topDomains: string[]): LookalikeRules {
  const r = new RuleReader('lookalike.json', raw);
  const multiPartSuffixes = new Set(r.strList('multiPartSuffixes'));
  const asciiConfusables = r.pairList('asciiConfusables');
  const unicodeConfusables = new Map(Object.entries(r.obj('unicodeConfusables').strMap()));
  for (const letter of unicodeConfusables.keys()) {
    if ([...letter].length !== 1) r.fail('unicodeConfusables', `key "${letter}" must be a single character`);
  }

  // Prepare each well-known name once. The first domain listed for a name wins.
  const brands: LookalikeBrand[] = [];
  const brandLabels = new Set<string>();
  for (const domain of topDomains) {
    const parts = splitHostname(domain, multiPartSuffixes);
    if (!parts || brandLabels.has(parts.label)) continue;
    brandLabels.add(parts.label);
    brands.push({
      label: parts.label,
      tld: parts.tld,
      domain: parts.domain,
      skeleton: asciiSkeleton(parts.label, asciiConfusables),
    });
  }

  return {
    ...readMeta(r, 'lookalike'),
    bannerOn: r.strList('bannerOn', { allowEmpty: true }).map((kind, index) => {
      if (!LOOKALIKE_KINDS.includes(kind as LookalikeKind)) {
        r.fail(`bannerOn[${index}]`, `must be one of: ${LOOKALIKE_KINDS.join(', ')}`);
      }
      return kind as LookalikeKind;
    }),
    topDomains: new Set(topDomains),
    brands,
    brandLabels,
    multiPartSuffixes,
    asciiConfusables,
    unicodeConfusables,
    minBrandLength: r.num('minBrandLength', { min: 2, max: 20 }),
    editDistance: r.objList('editDistance').map((tier) => ({
      minBrandLength: tier.num('minBrandLength', { min: 3, max: 40 }),
      max: tier.num('max', { min: 1, max: 3 }),
    })),
    nearRequiresSameTld: r.bool('nearRequiresSameTld'),
    nearAllowLabels: new Set(r.strList('nearAllowLabels', { allowEmpty: true })),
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
