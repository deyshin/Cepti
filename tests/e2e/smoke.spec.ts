import { expect, launcher, openPanel, test } from './harness';

test.describe('the extension on live pages', () => {
  test('flags guilt-trip buttons, explains them, and rewrites one on request', async ({ page, server }) => {
    await page.goto(server.url('confirmshaming.html'));

    await expect(launcher(page)).toHaveText('3 findings');
    await expect(page.getByRole('button', { name: /^Finding \d: Guilt-trip button/ })).toHaveCount(3);

    const panel = await openPanel(page);
    await expect(panel.getByRole('heading', { level: 3 })).toHaveCount(3);
    await expect(panel.getByText('This button tries to make you feel bad for saying no.').first()).toBeVisible();

    await panel.getByRole('button', { name: 'Change the words to "No thanks"' }).first().click();
    await expect(page.locator('#exit-decline')).toHaveText('No thanks');
    await expect(panel.locator('.state')).toContainText('Fixed');

    await panel.getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('#exit-decline')).toHaveText('I prefer paying full price');
  });

  test('unticks boxes that were ticked for the shopper', async ({ page, server }) => {
    await page.goto(server.url('prechecked.html'));
    await expect(launcher(page)).toHaveText('5 findings');

    const panel = await openPanel(page);
    await panel.getByRole('button', { name: 'Fix all (5)' }).click();

    await expect(page.locator('#insurance')).not.toBeChecked();
    await expect(page.locator('#newsletter')).not.toBeChecked();
    await expect(page.locator('#partners')).not.toBeChecked();
    await expect(page.locator('#autoship')).not.toBeChecked();
    await expect(page.locator('#priority')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#remember')).toBeChecked();
  });

  test('leaves a box alone once the shopper has ticked it themselves', async ({ page, server }) => {
    await page.goto(server.url('prechecked.html'));
    await expect(launcher(page)).toHaveText('5 findings');

    // A real click: gift wrap is an "add-on", but this tick is the shopper's own choice.
    await page.locator('#giftwrap').check();
    await page.waitForTimeout(1800);
    await expect(launcher(page)).toHaveText('5 findings');

    // Unticking a pre-ticked box by hand resolves that finding.
    await page.locator('#insurance').uncheck();
    await expect(launcher(page)).toHaveText('4 findings');
  });

  test('adds nothing to a clean page', async ({ page, server }) => {
    await page.goto(server.url('clean.html'));
    await page.waitForTimeout(1500);
    await expect(page.locator('dpx-overlay')).toHaveCount(0);
  });

  test('shows the number of open findings on the toolbar button', async ({ page, server, background }) => {
    await page.goto(server.url('confirmshaming.html'));
    await expect(launcher(page)).toHaveText('3 findings');
    const badge = () =>
      background.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        return chrome.action.getBadgeText({ tabId: tab!.id! });
      });
    await expect.poll(badge).toBe('3');
  });
});
