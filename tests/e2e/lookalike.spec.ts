import { expect, launcher, openOptions, test } from './harness';

/**
 * Detector 7 against a real address bar. The test browser maps a few made-up
 * look-alike hostnames to the local fixture server (see harness.ts).
 */

const banner = (page: import('@playwright/test').Page) =>
  page.getByRole('region', { name: 'Web address warning' });

test.describe('lookalike domain warning', () => {
  test('warns about a confusable address without blocking the page', async ({ page, server }) => {
    await page.goto(server.urlOn('paypa1.com', 'lookalike.html'));

    await expect(banner(page)).toBeVisible();
    await expect(banner(page).getByRole('alert')).toContainText('This may be a fake website');
    await expect(
      banner(page).getByText('This address is paypa1.com. It looks like paypal.com, but it is not the same site.'),
    ).toBeVisible();
    await expect(launcher(page)).toHaveText('1 finding');

    // The page behind still works, by mouse and keyboard, and focus was not taken.
    expect(await page.evaluate(() => document.body.inert)).toBe(false);
    await expect(banner(page).getByRole('button', { name: 'Leave this page' })).not.toBeFocused();
    await page.locator('#email').click();
    await expect(page.locator('#email')).toBeFocused();

    // Escape closes it from inside; the finding stays in the list.
    await banner(page).getByRole('button', { name: 'Leave this page' }).focus();
    await page.keyboard.press('Escape');
    await expect(banner(page)).toBeHidden();
    await expect(launcher(page)).toHaveText('1 finding');
  });

  test('"Dismiss" closes the warning until the next visit', async ({ page, server }) => {
    await page.goto(server.urlOn('paypa1.com', 'lookalike.html'));
    await banner(page).getByRole('button', { name: 'Dismiss this warning' }).click();
    await expect(banner(page)).toBeHidden();
    await expect(launcher(page)).toHaveText('1 finding');
    await page.reload();
    await expect(banner(page)).toBeVisible();
  });

  test('"Do not warn me on this site" is remembered, listed in settings, and can be taken back', async ({
    page,
    server,
    context,
    extensionId,
  }) => {
    const url = server.urlOn('paypa1.com', 'lookalike.html');
    await page.goto(url);
    await banner(page).getByRole('button', { name: 'Do not warn me on this site' }).click();
    await expect(banner(page)).toBeHidden();

    // No warning on the next visit.
    await page.reload();
    await page.waitForTimeout(1200);
    await expect(banner(page)).toBeHidden();

    // The choice is visible in settings and removable.
    const options = await openOptions(context, extensionId);
    const row = options.locator('#trusted-list li', { hasText: 'paypa1.com' });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Remove paypa1.com' }).click();
    await expect(options.getByRole('status')).toHaveText('Removed paypa1.com.');
    await expect(options.getByText('None.', { exact: true })).toBeVisible();
    await options.close();

    // Warned again.
    await page.reload();
    await expect(banner(page)).toBeVisible();
  });

  test('"Leave this page" goes back to where the visitor came from', async ({ page, server }) => {
    await page.goto(server.url('clean.html'));
    await page.goto(server.urlOn('paypa1.com', 'lookalike.html'));
    await banner(page).getByRole('button', { name: 'Leave this page' }).click();
    await expect(page).toHaveURL(server.url('clean.html'));
  });

  test('"Leave this page" shows a blank page when there is nowhere to go back to', async ({ page, server }) => {
    await page.goto(server.urlOn('rnicrosoft.com', 'lookalike.html'));
    await expect(banner(page).getByText('It looks like microsoft.com', { exact: false })).toBeVisible();
    await banner(page).getByRole('button', { name: 'Leave this page' }).click();
    await expect(page).toHaveURL(/^(about:blank|chrome:\/\/new-tab-page\/?)$/);
  });

  test('warns about look-alike letters from another alphabet', async ({ page, server }) => {
    await page.goto(server.urlOn('xn--pypal-4ve.com', 'lookalike.html'));
    await expect(
      banner(page).getByText('This address uses look-alike letters to copy paypal.com. It is not the same site.'),
    ).toBeVisible();
  });

  test('lists a one-typo address without a banner', async ({ page, server }) => {
    await page.goto(server.urlOn('paypall.com', 'lookalike.html'));
    await expect(launcher(page)).toHaveText('1 finding');
    await expect(banner(page)).toBeHidden();
    expect(await page.evaluate(() => document.body.inert)).toBe(false);
    // The page still works.
    await page.locator('#email').click();
    await expect(page.locator('#email')).toBeFocused();
  });

  test('says nothing about the same page on an honest address', async ({ page, server }) => {
    await page.goto(server.urlOn('fernleaf-books.test', 'lookalike.html'));
    await page.waitForTimeout(1500);
    await expect(page.locator('dpx-overlay')).toHaveCount(0);
  });
});
