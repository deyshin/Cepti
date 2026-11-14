import { afterEach, describe, expect, it } from 'vitest';
import { Controller } from '@/content/controller';
import { createDetectors, DefaultDetectorEnv, runDetectors } from '@/detectors';
import { OVERLAY_TAG } from '@/lib/ns';
import { defaultSettings } from '@/lib/settings';
import { loadRules } from '@/rules';
import { loadFixture, removeAllFixtures, wait } from './helpers/fixture';

afterEach(removeAllFixtures);

describe('clean page', () => {
  it('produces zero findings from every detector', async () => {
    const page = await loadFixture('clean');
    const rules = loadRules();
    const errors: unknown[] = [];
    const detectors = createDetectors(rules, new DefaultDetectorEnv());

    for (const detector of detectors) {
      const findings = runDetectors([detector], page.doc, { onError: (_id, error) => errors.push(error) });
      expect(findings, `${detector.id} flagged: ${findings.map((f) => f.elementSelector).join(', ')}`).toEqual([]);
    }
    expect(errors).toEqual([]);
  });

  it('stays clean when watched over time (nothing ticks, nothing drifts)', async () => {
    const page = await loadFixture('clean');
    const detectors = createDetectors(loadRules(), new DefaultDetectorEnv());
    for (let round = 0; round < 3; round++) {
      expect(runDetectors(detectors, page.doc)).toEqual([]);
      await wait(400);
    }
  });

  it('gets no overlay and no page changes at all', async () => {
    const page = await loadFixture('clean');
    const before = page.doc.documentElement.outerHTML;
    const counts: number[] = [];
    const controller = new Controller({
      doc: page.doc,
      rules: loadRules(),
      settings: defaultSettings(),
      hooks: { onCount: (count) => counts.push(count) },
    });
    controller.start();

    expect(page.doc.querySelector(OVERLAY_TAG)).toBeNull();
    expect(page.doc.documentElement.outerHTML).toBe(before);
    expect(controller.getState().findings).toEqual([]);
    expect(counts).toEqual([0]);
    controller.stop();
  });
});
