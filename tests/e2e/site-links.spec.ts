import { expect, test } from '@playwright/test';

/**
 * The adapter detail page's target-site interaction.
 *
 * The "适用网站" card lists the origins the package declares. Each one is a real link so
 * the action still works with JavaScript disabled; the new tab is the promised behaviour,
 * not a client-side substitute.
 */

test('opens the declared target site in a new tab', async ({ context, page }) => {
  // The fixture origin is a reserved example domain that does not resolve. Fulfilling it
  // locally proves the click navigates to the declared origin without depending on DNS.
  await context.route('https://example.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>fixture</title>' }),
  );

  await page.goto('/adapters/fixture-reader/');
  const link = page.locator('a.site-link');
  await expect(link).toHaveCount(1);
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', 'https://example.test');
  await expect(link).toHaveAttribute('target', '_blank');
  const rel = await link.getAttribute('rel');
  expect(rel).toContain('noopener');
  expect(rel).toContain('noreferrer');
  await expect(link).toContainText('在新标签页打开');

  const popupPromise = page.waitForEvent('popup');
  await link.click();
  const popup = await popupPromise;
  await expect.poll(() => popup.url()).toBe('https://example.test/');
  await popup.close();
});

test('the site link is present in the served HTML without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto('/adapters/fixture-reader/');
    const link = page.locator('a.site-link');
    await expect(link).toHaveCount(1);
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noreferrer/);
  } finally {
    await context.close();
  }
});
