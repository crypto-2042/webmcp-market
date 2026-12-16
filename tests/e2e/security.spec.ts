import { expect, test } from '@playwright/test';

/**
 * Security and privacy properties that must hold in a real browser.
 *
 * These are asserted against the served site rather than against a rendered string,
 * because the failure modes they guard against (a third-party request, an inline script
 * blocked by CSP, a page that leaks a referrer) only exist once a browser is involved.
 */

test('makes no third-party network requests', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    // Anything not on the test origin is by definition third-party here.
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      external.push(request.url());
    }
  });

  for (const route of ['/', '/adapters/fixture-reader/', '/guides/get-started/', '/privacy/']) {
    await page.goto(route);
    await page.waitForLoadState('networkidle');
  }

  expect(external, 'the site must not contact any third party').toEqual([]);
});

test('loads no resource that the CSP would block', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error' && /Content Security Policy/i.test(text)) {
      violations.push(text);
    }
  });
  page.on('pageerror', (error) => {
    violations.push(String(error));
  });

  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.goto('/adapters/fixture-reader/versions/1.0.0/');
  await page.waitForLoadState('networkidle');

  expect(violations, 'no CSP violation or page error is acceptable').toEqual([]);
});

test('renders evaluated markup as text', async ({ page }) => {
  // A query string is the one input a visitor controls, so it is the realistic vector.
  await page.goto('/?q=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E');
  await page.waitForLoadState('networkidle');

  await expect(page.getByLabel('搜索')).toHaveValue('<img src=x onerror=alert(1)>');
  // Nothing should have become an element, and no dialog should have opened.
  expect(await page.locator('img').count()).toBe(0);
  expect(await page.locator('svg').count()).toBe(0);
});

test('sends no referrer to external links', async ({ page }) => {
  await page.goto('/adapters/fixture-reader/');
  const externalLinks = page.locator('a[href^="http"]');
  const count = await externalLinks.count();
  expect(count, 'the fixture has external evidence links to check').toBeGreaterThan(0);

  for (let index = 0; index < count; index += 1) {
    const rel = await externalLinks.nth(index).getAttribute('rel');
    expect(rel, 'every external link needs noreferrer').toContain('noreferrer');
  }
});

test('does not store state the site claims not to keep', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  // No cookie and no local storage: the site has no session to preserve, and inferring
  // installation state from storage is explicitly out of scope.
  const cookies = await page.context().cookies();
  expect(cookies).toEqual([]);

  const storage = await page.evaluate(() => ({
    local: window.localStorage.length,
    session: window.sessionStorage.length,
  }));
  expect(storage).toEqual({ local: 0, session: 0 });
});
