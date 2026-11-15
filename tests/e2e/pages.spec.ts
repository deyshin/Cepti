import { activeTabId, expect, launcher, openOptions, openPanel, openPopup, test, toolbarBadge } from './harness';

test.describe('toolbar popup', () => {
  test('lists the findings of the current tab and fixes them all', async ({ page, server, context, extensionId, background }) => {
    await page.goto(server.url('prechecked.html'));
    await expect(launcher(page)).toHaveText('5 findings');
    const tabId = await activeTabId(background);
    await expect.poll(() => toolbarBadge(background, tabId)).toBe('5');

    const popup = await openPopup(context, extensionId, tabId);
    await expect(popup.getByRole('status')).toHaveText('5 findings on this page.');
    await expect(popup.getByRole('heading', { level: 3 })).toHaveCount(5);
    await expect(popup.getByText('“Shipping insurance — protect your parcel for only $4.99 (most shoppers choose this)”')).toBeVisible();

    await popup.getByRole('button', { name: 'Fix all (5)' }).click();
    await expect(popup.getByRole('status')).toHaveText('Nothing left to fix on this page.');
    await expect(popup.getByRole('button', { name: 'Undo' })).toHaveCount(5);

    await expect(page.locator('#insurance')).not.toBeChecked();
    await expect(page.locator('#autoship')).not.toBeChecked();
    await expect(page.locator('#priority')).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => toolbarBadge(background, tabId)).toBe('');

    // Undo one from the popup.
    await popup.locator('.item').first().getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('#insurance')).toBeChecked();
    await expect(popup.getByRole('status')).toHaveText('1 finding on this page.');
    await expect.poll(() => toolbarBadge(background, tabId)).toBe('1');
  });

  test('switches a detector off and on for every page', async ({ page, server, context, extensionId, background }) => {
    await page.goto(server.url('confirmshaming.html'));
    await expect(launcher(page)).toHaveText('3 findings');
    const popup = await openPopup(context, extensionId, await activeTabId(background));

    await popup.getByText('What to look for').click();
    const toggle = popup.getByRole('checkbox', { name: /^Guilt-trip button/ });
    await expect(toggle).toBeChecked();
    await toggle.uncheck();

    await expect(page.locator('dpx-overlay .launcher')).toBeHidden();
    await expect(popup.getByRole('status')).toHaveText('Nothing is flagged on this page.');

    await toggle.check();
    await expect(launcher(page)).toHaveText('3 findings');
    await expect(popup.getByRole('status')).toHaveText('3 findings on this page.');
  });

  test('pauses a site: nothing is checked, and fixes are taken back', async ({ page, server, context, extensionId, background }) => {
    await page.goto(server.url('confirmshaming.html'));
    const panel = await openPanel(page);
    await panel.getByRole('button', { name: 'Fix all (3)' }).click();
    await expect(page.locator('#exit-decline')).toHaveText('No thanks');

    const popup = await openPopup(context, extensionId, await activeTabId(background));
    await popup.getByRole('checkbox', { name: 'Pause on localhost' }).check();
    await expect(popup.getByRole('status')).toHaveText('Paused on localhost. Nothing is checked or changed here.');

    await expect(page.locator('dpx-overlay')).toHaveCount(0);
    await expect(page.locator('#exit-decline')).toHaveText('I prefer paying full price');

    // Still paused after a reload, and on other pages of the site.
    await page.goto(server.url('prechecked.html'));
    await page.waitForTimeout(1200);
    await expect(page.locator('dpx-overlay')).toHaveCount(0);

    // The paused site shows up in settings, and can be resumed from there.
    const options = await openOptions(context, extensionId);
    await options.getByRole('button', { name: 'Remove localhost' }).click();
    await expect(options.getByText('No sites are paused.')).toBeVisible();
    await expect(launcher(page)).toHaveText('5 findings');
  });

  test('explains itself on pages it cannot check', async ({ context, extensionId, background }) => {
    const blank = await context.newPage();
    await blank.goto('about:blank');
    await blank.bringToFront();
    const popup = await openPopup(context, extensionId, await activeTabId(background));
    await expect(popup.getByRole('status')).toHaveText('This page cannot be checked.');
    await expect(popup.getByText('Add-ons are not allowed on browser pages', { exact: false })).toBeVisible();
    await expect(popup.getByRole('checkbox', { name: /^Pause on/ })).toBeHidden();
  });

  test('has a named heading structure, labelled controls, and a visible focus ring', async ({
    page,
    server,
    context,
    extensionId,
    background,
  }) => {
    await page.goto(server.url('prechecked.html'));
    await expect(launcher(page)).toHaveText('5 findings');
    const popup = await openPopup(context, extensionId, await activeTabId(background));

    await expect(popup).toHaveTitle(/findings on this page$/);
    await expect(popup.locator('html')).toHaveAttribute('lang', 'en');
    await expect(popup.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(popup.getByRole('heading', { level: 2, name: 'This page' })).toBeVisible();
    await expect(popup.getByRole('main')).toBeVisible();

    for (const button of await popup.getByRole('button').all()) {
      if (!(await button.isVisible())) continue;
      expect((await button.textContent())?.trim() || (await button.getAttribute('aria-label'))).toBeTruthy();
      const box = await button.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(24);
      expect(box!.height).toBeGreaterThanOrEqual(24);
    }

    // Keyboard focus is clearly drawn.
    await popup.keyboard.press('Tab');
    const outline = await popup.evaluate(() => {
      const el = document.activeElement!;
      const style = getComputedStyle(el);
      return { tag: el.tagName, width: Number.parseFloat(style.outlineWidth), style: style.outlineStyle };
    });
    expect(outline.tag).toBe('BUTTON');
    expect(outline.style).toBe('solid');
    expect(outline.width).toBeGreaterThanOrEqual(2);
  });
});

test.describe('options page', () => {
  test('saves every switch at once and applies it to open pages', async ({ page, server, context, extensionId }) => {
    await page.goto(server.url('confirmshaming.html'));
    await expect(page.getByRole('button', { name: /^Finding \d/ })).toHaveCount(3);

    const options = await openOptions(context, extensionId);
    await expect(options).toHaveTitle(/ settings$/);
    await expect(options.getByRole('checkbox')).toHaveCount(14);
    for (const box of await options.getByRole('checkbox').all()) await expect(box).toBeChecked();

    // Badges off: the list stays, the badges go.
    await options.getByRole('checkbox', { name: /^Show numbered badges/ }).uncheck();
    await expect(options.getByRole('status')).toHaveText('Saved.');
    await expect(page.getByRole('button', { name: /^Finding \d/ })).toHaveCount(0);
    await expect(launcher(page)).toHaveText('3 findings');

    // Settings survive closing the page.
    await options.reload();
    await expect(options.getByRole('checkbox', { name: /^Show numbered badges/ })).not.toBeChecked();
    await options.getByRole('checkbox', { name: /^Show numbered badges/ }).check();
    await expect(page.getByRole('button', { name: /^Finding \d/ })).toHaveCount(3);
  });

  test('states the privacy promises and lets the user delete what is stored', async ({ page, server, context, extensionId }) => {
    // Visit a page with sale timers so there is something remembered.
    await page.goto(server.url('countdown.html'));
    await page.waitForTimeout(4000);

    const options = await openOptions(context, extensionId);
    const privacy = options.getByRole('region', { name: 'Privacy' });
    await expect(privacy.getByText('It makes no network requests', { exact: false })).toBeVisible();
    await expect(privacy.getByText('It never reads what you type, and it never touches password fields.')).toBeVisible();
    await expect(privacy.getByText(/^\d+ timers? (is|are) remembered right now\.$/)).toBeVisible();

    await privacy.getByRole('button', { name: 'Forget remembered timers' }).click();
    await expect(options.getByRole('status')).toHaveText(/^Forgot \d+ timers?\.$/);
    await expect(privacy.getByText('No timers are remembered right now.')).toBeVisible();
    await expect(privacy.getByRole('button', { name: 'Forget remembered timers' })).toBeDisabled();
  });
});

test.describe('report this page', () => {
  test('from the popup: mark a part, review, save to a file and to this browser only', async ({
    page,
    server,
    context,
    background,
    extensionId,
    requests,
  }) => {
    await page.goto(server.url('choice.html'));
    await expect(launcher(page)).toBeVisible();
    const tabId = await activeTabId(background);
    const popup = await openPopup(context, extensionId, tabId);
    await popup.getByRole('button', { name: 'Report this page' }).click();
    await popup.close();
    await page.bringToFront();

    const form = page.getByRole('region', { name: 'Report this page' });
    await expect(form).toBeVisible();
    await form.getByLabel('I could not do what I came to do').check();
    await form.getByLabel('What happened? (optional)').fill('The cancel link is nearly invisible.');
    await form.getByRole('button', { name: 'Point at the part of the page' }).click();
    await page.locator('#cancel-link').click();
    await expect(form.getByText('Marked: #cancel-link')).toBeVisible();
    // Words are masked unless asked for.
    await expect(form.getByRole('group', { name: 'Everything that will be saved' })).toContainText('xxxxxx xxxxxxxxxxxx');

    const before = requests.length;
    const [download] = await Promise.all([page.waitForEvent('download'), form.getByRole('button', { name: 'Save report' }).click()]);
    expect(download.suggestedFilename()).toMatch(/-report-\d{8}-\d{6}\.json$/);
    await expect(form).toBeHidden();

    const stored = await background.evaluate(() => chrome.storage.local.get('dpx:reports'));
    const reports = stored['dpx:reports'] as { reason: string; note: string; page: { address: string } }[];
    expect(reports).toHaveLength(1);
    expect(reports[0]!.reason).toBe('blocked');
    expect(reports[0]!.note).toBe('The cancel link is nearly invisible.');
    expect(reports[0]!.page.address).toBe(server.url('choice.html'));
    // Saving made no request to anywhere but the file itself.
    expect(requests.slice(before).filter((url) => /^https?:/.test(url))).toEqual([]);

    const options = await openOptions(context, extensionId);
    await expect(options.getByText('1 report is saved.')).toBeVisible();
    await options.getByRole('button', { name: 'Delete all reports' }).click();
    await expect(options.getByText('No reports are saved.')).toBeVisible();
  });
});
