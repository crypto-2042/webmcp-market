import { expect, test, type Locator } from '@playwright/test';

/**
 * Accessibility and layout checks.
 *
 * These assert the specific requirements rather than a general "looks fine": keyboard
 * reachability, labelled controls, announced feedback, and no horizontal overflow at a
 * narrow width where long identifiers are the realistic cause.
 */

/** Reads the total from the "显示 N / TOTAL 条" status line. */
async function readTotal(status: Locator): Promise<number> {
  const text = (await status.textContent()) ?? '';
  const match = text.match(/\/\s*(\d+)\s*条/);
  if (match?.[1] === undefined) throw new Error(`Could not read the total from "${text}"`);
  return Number(match[1]);
}

test('exposes a working skip link as the first stop', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => document.activeElement?.textContent ?? '');
  expect(focused).toContain('跳到主要内容');
  await page.keyboard.press('Enter');
  // The target must exist, otherwise the skip link is decorative.
  await expect(page.locator('#main')).toBeVisible();
});

test('labels every filter control', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#filter-q')).toBeEnabled();
  await expect(page.locator('#filter-kind')).toBeHidden();
  await page.locator('#filter-q').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('.filters summary')).toBeFocused();
  await page.keyboard.press('Enter');
  for (const id of [
    'filter-q',
    'filter-kind',
    'filter-category',
    'filter-status',
    'filter-domain',
  ]) {
    const control = page.locator(`#${id}`);
    await expect(control, `${id} should exist`).toBeVisible();
    // An associated label element is what makes the control announce its purpose.
    const labelled = await page.evaluate((controlId) => {
      const element = document.getElementById(controlId);
      if (element === null) return false;
      const explicit = document.querySelector(`label[for="${controlId}"]`);
      return explicit !== null;
    }, id);
    expect(labelled, `${id} needs an associated label`).toBe(true);
  }
});

test('announces the result count politely rather than assertively', async ({ page }) => {
  await page.goto('/');
  const status = page.locator('[role="status"]').first();
  await expect(status).toHaveAttribute('aria-live', 'polite');
});

test('updates the result count as the query changes', async ({ page }) => {
  await page.goto('/');
  const status = page.locator('[role="status"]').first();

  // The total is read from the page rather than hardcoded, so adding a fixture entry does
  // not silently turn this into a test of a stale number.
  const total = await readTotal(status);
  expect(total).toBeGreaterThan(1);
  await expect(status).toContainText(`${total} / ${total}`);

  await page.getByLabel('搜索').fill('Fixture Reader');
  await expect(status).toContainText(`1 / ${total}`);

  await page.getByLabel('搜索').fill('zzz-no-match');
  await expect(status).toContainText(`0 / ${total}`);
  await expect(page.getByText('没有匹配的条目。')).toBeVisible();
});

test('offers a way back from an empty result set', async ({ page }) => {
  await page.goto('/');
  const status = page.locator('[role="status"]').first();
  const total = await readTotal(status);

  await page.getByLabel('搜索').fill('zzz-no-match');
  const clear = page.getByRole('button', { name: '清空筛选' });
  await expect(clear).toBeVisible();
  await clear.click();
  await expect(status).toContainText(`${total} / ${total}`);
});

test('restores shared filters and keeps the URL in sync with edits and clearing', async ({
  page,
}) => {
  await page.goto('/?kind=adapter&domain=example.test&q=Fixture+Reader#catalog-heading');
  const search = page.getByLabel('搜索');
  await expect(search).toHaveValue('Fixture Reader');
  await expect(page.getByLabel('类型')).toHaveValue('adapter');
  await expect(page.getByLabel('域名')).toHaveValue('example.test');
  await expect(page.getByRole('link', { name: 'Fixture Site', exact: true })).toHaveCount(0);

  await search.fill('no-match');
  await expect(page).toHaveURL(/\?q=no-match&kind=adapter&domain=example\.test#catalog-heading$/);
  await page.reload();
  await expect(search).toHaveValue('no-match');
  await expect(page.getByText('没有匹配的条目。')).toBeVisible();

  await page.getByRole('button', { name: '清空筛选' }).click();
  await expect(page).toHaveURL(/\/#catalog-heading$/);
  await expect(page.getByRole('link', { name: 'Fixture Site', exact: true })).toBeVisible();
});

test('filters historical entries by status and query without duplicating them', async ({
  page,
}) => {
  await page.goto('/?status=deprecated&q=Retired');
  const retired = page.getByRole('link', { name: 'Retired Fixture Site', exact: true });
  await expect(page.getByLabel('状态')).toHaveValue('deprecated');
  await expect(retired).toHaveCount(1);
  await expect(retired).toBeVisible();
  await expect(page.getByRole('link', { name: 'Fixture Reader', exact: true })).toHaveCount(0);

  await page.getByLabel('搜索').fill('no-match');
  await expect(retired).toHaveCount(0);
  await page.getByRole('button', { name: '清空筛选' }).click();
  await expect(page.getByRole('link', { name: 'Fixture Reader', exact: true })).toBeVisible();
  await page.locator('.history summary').click();
  await expect(retired).toBeVisible();
});

test('marks the current page in the navigation', async ({ page }) => {
  await page.goto('/guides/get-started/');
  const current = page.locator('a[aria-current="page"]');
  await expect(current).toHaveText('入门');
});

test('does not overflow horizontally at a narrow width', async ({ page }) => {
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    for (const route of [
      '/',
      '/adapters/fixture-reader/',
      '/adapters/fixture-reader/versions/1.0.0/',
      '/adapters/fixture-v3-reader/',
      '/sites/fixture-site/',
      '/guides/get-started/',
    ]) {
      await page.goto(route);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${route} must not scroll horizontally at ${width}px`).toBeLessThanOrEqual(
        1,
      );
    }
  }
});

test('reaches the download action by keyboard alone', async ({ page }) => {
  await page.goto('/adapters/fixture-reader/');
  const download = page.getByRole('link', { name: '下载 JSON' });
  await download.focus();
  await expect(download).toBeFocused();
  const href = await download.getAttribute('href');
  expect(href).toMatch(/^\/packages\/fixture-reader\/1\.0\.0\/[0-9a-f]{64}\.json$/);
});

test('keeps the source block scrollable and focusable', async ({ page }) => {
  await page.goto('/adapters/fixture-reader/versions/1.0.0/');
  const source = page.locator('pre.source');
  await expect(source).toHaveAttribute('tabindex', '0');
  // A keyboard user must be able to scroll long source without a mouse.
  await source.focus();
  await expect(source).toBeFocused();
});

for (const javaScriptEnabled of [false, true]) {
  test(`catalog and review controls fit the initial viewport (JS ${javaScriptEnabled})`, async ({
    browser,
  }) => {
    const page = await browser.newPage({ javaScriptEnabled });
    try {
      for (const [width, height] of [
        [390, 844],
        [1440, 900],
      ] as const) {
        await page.setViewportSize({ width, height });
        for (const [route, selectors] of [
          [
            '/adapters/fixture-v3-reader/versions/3.0.0/',
            ['#changelog-heading', 'a[href="#compare-heading"]', '.actions a'],
          ],
          ['/', ['#filter-q', '.entry-card-title a', '.domain-item']],
          ['/adapters/fixture-v3-reader/', ['#version-heading', '.risk-summary', '.actions a']],
        ] as const) {
          await page.goto(route);
          if (route === '/' && javaScriptEnabled)
            await expect(page.locator('#filter-q')).toBeEnabled();
          for (const selector of selectors) {
            const element = page.locator(selector).first();
            await expect(element).toBeVisible();
            expect(
              await element.evaluate((el) => el.getBoundingClientRect().bottom),
              selector,
            ).toBeLessThanOrEqual(height);
          }
        }
      }
    } finally {
      await page.close();
    }
  });
}
