/**
 * Tiny runtime validation for the rule files. No dependencies.
 *
 * Rule files are hand-edited JSON. A typo in one must fail loudly, with the
 * file and the path of the bad value, not silently disable a detector.
 */

export class RuleError extends Error {
  constructor(
    readonly file: string,
    readonly path: string,
    problem: string,
  ) {
    super(`${file}: ${path || '(root)'} ${problem}`);
    this.name = 'RuleError';
  }
}

export class RuleReader {
  private readonly value: Record<string, unknown>;

  constructor(
    private readonly file: string,
    value: unknown,
    private readonly path = '',
  ) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new RuleError(file, path, 'must be an object');
    }
    this.value = value as Record<string, unknown>;
  }

  private at(key: string): string {
    return this.path ? `${this.path}.${key}` : key;
  }

  /** Rejects the value at `key` with a message that names the file and path. */
  fail(key: string, problem: string): never {
    throw new RuleError(this.file, this.at(key), problem);
  }

  has(key: string): boolean {
    return this.value[key] !== undefined;
  }

  keys(): string[] {
    return Object.keys(this.value);
  }

  str(key: string): string {
    const v = this.value[key];
    if (typeof v !== 'string' || v.trim() === '') this.fail(key, 'must be a non-empty string');
    return v;
  }

  optStr(key: string): string | undefined {
    return this.has(key) ? this.str(key) : undefined;
  }

  num(key: string, range: { min?: number; max?: number } = {}): number {
    const v = this.value[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) this.fail(key, 'must be a number');
    if (range.min !== undefined && v < range.min) this.fail(key, `must be at least ${range.min}`);
    if (range.max !== undefined && v > range.max) this.fail(key, `must be at most ${range.max}`);
    return v;
  }

  bool(key: string): boolean {
    const v = this.value[key];
    if (typeof v !== 'boolean') this.fail(key, 'must be true or false');
    return v;
  }

  oneOf<T extends string>(key: string, allowed: readonly T[]): T {
    const v = this.str(key);
    if (!allowed.includes(v as T)) this.fail(key, `must be one of: ${allowed.join(', ')}`);
    return v as T;
  }

  strList(key: string, options: { allowEmpty?: boolean } = {}): string[] {
    const v = this.value[key];
    if (!Array.isArray(v)) this.fail(key, 'must be a list');
    if (v.length === 0 && !options.allowEmpty) this.fail(key, 'must not be empty');
    v.forEach((item, index) => {
      if (typeof item !== 'string' || item === '') {
        this.fail(`${key}[${index}]`, 'must be a non-empty string');
      }
    });
    return v as string[];
  }

  optStrList(key: string): string[] {
    return this.has(key) ? this.strList(key, { allowEmpty: true }) : [];
  }

  /** A list of regular-expression sources, compiled case-insensitively. */
  regexList(key: string, options: { allowEmpty?: boolean } = {}): RegExp[] {
    return this.strList(key, options).map((source, index) => {
      try {
        return new RegExp(source, 'i');
      } catch (error) {
        return this.fail(`${key}[${index}]`, `is not a valid regular expression: ${String(error)}`);
      }
    });
  }

  /** One regular-expression source, compiled case-insensitively. */
  regex(key: string): RegExp {
    const source = this.str(key);
    try {
      return new RegExp(source, 'i');
    } catch (error) {
      return this.fail(key, `is not a valid regular expression: ${String(error)}`);
    }
  }

  /** A non-empty list of objects, each handed back as its own reader. */
  objList(key: string): RuleReader[] {
    const v = this.value[key];
    if (!Array.isArray(v) || v.length === 0) this.fail(key, 'must be a non-empty list');
    return v.map((item, index) => new RuleReader(this.file, item, this.at(`${key}[${index}]`)));
  }

  /** A list of `[from, to]` string pairs. `from` must not be empty; `to` may be. */
  pairList(key: string): [string, string][] {
    const v = this.value[key];
    if (!Array.isArray(v) || v.length === 0) this.fail(key, 'must be a non-empty list');
    return v.map((item, index) => {
      const ok =
        Array.isArray(item) &&
        item.length === 2 &&
        typeof item[0] === 'string' &&
        item[0] !== '' &&
        typeof item[1] === 'string';
      if (!ok) this.fail(`${key}[${index}]`, 'must be a pair of strings like ["rn", "m"]');
      return [item[0], item[1]] as [string, string];
    });
  }

  /** A CSS selector string, checked by running it once. */
  selector(key: string): string {
    const v = this.str(key);
    assertSelector(v, () => this.fail(key, 'is not a valid CSS selector'));
    return v;
  }

  selectorList(key: string, options: { allowEmpty?: boolean } = {}): string[] {
    const list = this.strList(key, options);
    list.forEach((sel, index) =>
      assertSelector(sel, () => this.fail(`${key}[${index}]`, 'is not a valid CSS selector')),
    );
    return list;
  }

  optSelectorList(key: string): string[] {
    return this.has(key) ? this.selectorList(key, { allowEmpty: true }) : [];
  }

  obj(key: string): RuleReader {
    if (!this.has(key)) this.fail(key, 'is missing');
    return new RuleReader(this.file, this.value[key], this.at(key));
  }

  optObj(key: string): RuleReader | undefined {
    return this.has(key) ? this.obj(key) : undefined;
  }

  /** Every value of this object as a non-empty string. */
  strMap(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const key of this.keys()) out[key] = this.str(key);
    return out;
  }
}

function assertSelector(selector: string, onBad: () => never): void {
  if (typeof document === 'undefined') return; // no DOM (service worker): trust the tests
  try {
    document.createDocumentFragment().querySelector(selector);
  } catch {
    onBad();
  }
}
