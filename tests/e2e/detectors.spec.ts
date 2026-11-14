import { expect, launcher, openPanel, test } from './harness';

/**
 * Detectors 3–6 in the real extension, on the specimen pages.
 * (Detectors 1 and 2 are in smoke.spec.ts, detector 7 in lookalike.spec.ts.)
 */

test.describe('fake countdown timers', () => {
  test('flags a looping timer in one visit, and timers that restart after a reload', async ({ page, server }) => {
    await page.goto(server.url('countdown.html'));

    // First visit: only the cart timer can be proven fake, once it loops.
    await expect(launcher(page)).toHaveText('1 finding', { timeout: 15_000 });
    let panel = await openPanel(page);
    await expect(panel.getByText('This timer ran out and then started again. The deadline is not real.')).toBeVisible();
    await expect(panel.getByText('High concern')).toBeVisible();

    // Second visit: the other two start from the top again, which a real deadline would not.
    await page.reload();
    await expect(launcher(page)).toHaveText(/^[23] findings$/, { timeout: 15_000 });
    panel = await openPanel(page);
    await expect(
      panel.getByText('This timer started over when the page loaded again. The deadline may not be real.'),
    ).toHaveCount(2, { timeout: 15_000 });

    // Fix one: the timer is hidden and a note takes its place.
    const before = await page.locator('#deal-timer').isVisible();
    expect(before).toBe(true);
    await panel
      .locator('.item', { hasText: 'started over' })
      .first()
      .getByRole('button', { name: 'Hide this timer' })
      .click();
    await expect(page.getByText('Timer hidden. It starts over, so the deadline may not be real.')).toBeVisible();
    const hidden = (await page.locator('#deal-timer').isHidden()) || (await page.locator('#sale-boxes').isHidden());
    expect(hidden).toBe(true);
  });
});

test.describe('fake scarcity', () => {
  test('marks pressure claims as unverified and raises the ones whose numbers jump around', async ({ page, server }) => {
    await page.goto(server.url('scarcity.html'));
    await expect(launcher(page)).toHaveText('5 findings');

    const panel = await openPanel(page);
    await expect(panel.getByText('This claim pushes you to hurry. There is no way to check if it is true.').first()).toBeVisible();
    // After a few seconds the stock and viewer numbers have bounced: those two are raised.
    await expect(panel.getByText('This number keeps jumping up and down. It looks made up to rush you.')).toHaveCount(2, {
      timeout: 15_000,
    });
    await expect(panel.getByText('Medium concern')).toHaveCount(2);
    await expect(panel.getByText('Low concern')).toHaveCount(3);

    await panel
      .locator('.item', { hasText: 'Selling fast' })
      .getByRole('button', { name: 'Dim it and mark it as unverified' })
      .click();
    await expect(page.getByText('Unverified claim', { exact: true })).toBeVisible();
    await expect(page.locator('#fast')).toHaveCSS('opacity', '0.55');
  });
});

test.describe('buried renewal terms', () => {
  test('flags small and faint renewal text and makes it readable', async ({ page, server }) => {
    await page.goto(server.url('renewal-terms.html'));
    await expect(launcher(page)).toHaveText('4 findings');

    const panel = await openPanel(page);
    await expect(panel.getByText('High concern')).toHaveCount(4);
    await expect(panel.getByText('It is very small, so it is easy to miss.', { exact: false })).toHaveCount(1);

    await expect(page.locator('#tiny')).toHaveCSS('font-size', '9px');
    await panel.getByRole('button', { name: 'Fix all (4)' }).click();
    for (const id of ['#tiny', '#faint', '#both', '#ghost']) {
      await expect(page.locator(id)).toHaveCSS('font-size', '16px');
      await expect(page.locator(id)).toHaveCSS('color', 'rgb(0, 0, 0)');
      await expect(page.locator(id)).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(page.locator(id)).toHaveCSS('opacity', '1');
    }
    // Readable terms were never touched.
    await expect(page.locator('#clear')).not.toHaveAttribute('style', /.+/);
    await expect(panel.getByRole('heading', { level: 2 })).toHaveText(/: 0 findings$/);
  });
});

test.describe('asymmetric consent', () => {
  test('flags a link-styled "Reject all" and a bar with no way to refuse, and evens out the choice', async ({
    page,
    server,
  }) => {
    await page.goto(server.url('consent.html'));
    await expect(launcher(page)).toHaveText('2 findings');

    const panel = await openPanel(page);
    await expect(
      panel.getByText('Here "yes" is a big button, but "no" is only a plain link. Both choices should look the same.'),
    ).toBeVisible();
    await expect(
      panel.getByText('This pop-up has a "yes" button but no clear way to say no. You should be able to refuse right here.'),
    ).toBeVisible();
    // A missing "no" cannot be restyled into existence.
    await expect(panel.getByText('No automatic fix for this one.')).toHaveCount(1);

    const reject = page.locator('#reject');
    const accept = page.locator('#accept');
    await expect(reject).toHaveCSS('font-size', '11px');
    await panel.getByRole('button', { name: 'Make both choices look the same' }).click();

    await expect(reject).toHaveCSS('font-size', '20px');
    await expect(reject).toHaveCSS('background-color', 'rgb(22, 163, 74)');
    await expect(reject).toHaveCSS('color', 'rgb(255, 255, 255)');
    const [yes, no] = await Promise.all([accept.boundingBox(), reject.boundingBox()]);
    expect(no!.width * no!.height).toBeGreaterThanOrEqual(yes!.width * yes!.height - 1);

    // The page's own "Reject all" still works as a link: the fix only restyles.
    await expect(reject).toHaveAttribute('href', '#');
    // One open finding is left: the bar that offers no "no" at all.
    await expect(panel.getByRole('heading', { level: 2 })).toHaveText(/: 1 finding$/);
  });
});

test.describe('the clean page', () => {
  test('stays untouched over time and across a reload', async ({ page, server }) => {
    await page.goto(server.url('clean.html'));
    await page.waitForTimeout(4000);
    await expect(page.locator('dpx-overlay')).toHaveCount(0);

    // The honest countdown was remembered; a reload is a real test of it.
    await page.reload();
    await page.waitForTimeout(4000);
    await expect(page.locator('dpx-overlay')).toHaveCount(0);
    await expect(page.locator('[data-dpx-ui], [data-dpx-fixed]')).toHaveCount(0);
  });
});
