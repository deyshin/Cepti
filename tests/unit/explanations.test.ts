import { describe, expect, it } from 'vitest';
import { detectorMetas, explain, loadRules } from '@/rules';
import { fleschKincaidGrade, sentenceCount } from './helpers/readability';

/**
 * Every explanation a user can see must be plain: at most two sentences, at a
 * 6th–8th grade reading level or easier. This test reads them straight from
 * the rule files, so a new explanation is checked the moment it is added.
 */

/** Stand-in values for placeholders, so the measured text is what users read. */
const SAMPLE_VALUES = {
  brand: 'paypal.com',
  host: 'paypa1.com',
  count: 3,
  size: 9,
  ratio: '2.1',
};

const all = detectorMetas(loadRules()).flatMap((meta) =>
  Object.keys(meta.explanations).map((key) => ({
    name: `${meta.id} / ${key}`,
    text: explain(meta, key, SAMPLE_VALUES),
  })),
);

describe('explanation text', () => {
  it('exists for every detector', () => {
    expect(all.length).toBeGreaterThanOrEqual(2);
  });

  it.each(all)('$name has no unfilled placeholder', ({ text }) => {
    expect(text).not.toMatch(/\{\w+\}/);
  });

  it.each(all)('$name is at most two sentences', ({ text }) => {
    expect(sentenceCount(text), text).toBeLessThanOrEqual(2);
    expect(sentenceCount(text), text).toBeGreaterThanOrEqual(1);
  });

  it.each(all)('$name reads at 8th grade level or easier', ({ text }) => {
    expect(fleschKincaidGrade(text), text).toBeLessThan(9);
  });
});

describe('readability helper', () => {
  it('scores simple text low and dense text high', () => {
    expect(fleschKincaidGrade('The cat sat on the mat. It was warm.')).toBeLessThan(3);
    expect(
      fleschKincaidGrade(
        'Notwithstanding aforementioned contractual stipulations, subscription continuation necessitates explicit affirmative authorization.',
      ),
    ).toBeGreaterThan(12);
  });

  it('counts sentences that end inside quotes', () => {
    expect(sentenceCount('This means no. It only means "No thanks."')).toBe(2);
    expect(sentenceCount('One sentence, with a comma')).toBe(1);
  });
});
