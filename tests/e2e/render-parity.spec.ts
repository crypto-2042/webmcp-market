import { expect, test, type Page } from '@playwright/test';

/**
 * The central constraint of using React on a static site.
 *
 * Production pages are generated as complete HTML and React only attaches behaviour. If
 * the first React render produced different text, the page would visibly change the
 * instant JavaScript loaded — and a reader with JavaScript disabled would get a different
 * catalog from everyone else.
 *
 * Comparing the two renders is the only way to keep that guarantee honest as the island
 * and the generator evolve independently.
 */

const ROUTES = [
  '/',
  '/adapters/fixture-reader/',
  '/adapters/fixture-reader/versions/1.0.0/',
  '/adapters/fixture-v3-reader/',
  '/adapters/fixture-v3-reader/versions/2.0.0/',
  '/adapters/fixture-v3-reader/versions/3.0.0/',
  '/sites/fixture-site/',
  '/publishers/fixture-author/',
  '/guides/get-started/',
  '/guides/publish/',
  '/guides/troubleshooting/',
  '/privacy/',
];

/**
 * Collapses whitespace so indentation differences are not reported as content changes.
 *
 * `<noscript>` text is excluded before comparing. It renders only when scripting is
 * disabled, so its presence is *by definition* a difference between the two contexts —
 * the point of the test is that everything else matches. Leaving it in would make the
 * assertion unsatisfiable rather than meaningful.
 */
async function visibleText(page: Page): Promise<string> {
  const parts = await page.evaluate(() => {
    const main = document.querySelector('main');
    if (main === null) return [];
    const clone = main.cloneNode(true) as HTMLElement;
    for (const element of clone.querySelectorAll('noscript')) element.remove();

    // Collect text per element rather than via `textContent`.
    //
    // `textContent` concatenates the source text nodes verbatim, so the JSX render (which
    // has no newlines between adjacent elements) and the generated HTML (which does)
    // produce different strings for identical visible content. Walking elements and
    // joining with a single space compares what a reader actually sees.
    const chunks: string[] = [];
    const walk = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) {
        const value = node.nodeValue ?? '';
        if (value.trim() !== '') chunks.push(value.trim());
        return;
      }
      for (const child of node.childNodes) walk(child);
    };
    walk(clone);
    return chunks;
  });
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

for (const route of [
  ...ROUTES,
  ...ROUTES.map((path) => (path.startsWith('/adapters/') ? path + 'en/' : '/en' + path)),
]) {
  test(`renders the same main text with and without JavaScript: ${route}`, async ({ browser }) => {
    const withoutJs = await browser.newContext({ javaScriptEnabled: false });
    const withJs = await browser.newContext({ javaScriptEnabled: true });

    try {
      const pageWithout = await withoutJs.newPage();
      await pageWithout.goto(route);
      const textWithout = await visibleText(pageWithout);

      const pageWith = await withJs.newPage();
      await pageWith.goto(route);
      // Wait for the island to mount; otherwise this could pass before hydration ran.
      await pageWith.waitForLoadState('networkidle');
      const textWith = await visibleText(pageWith);

      expect(textWithout.length, `no-JS main text should not be empty on ${route}`).toBeGreaterThan(
        0,
      );
      expect(textWith).toBe(textWithout);
    } finally {
      await withoutJs.close();
      await withJs.close();
    }
  });
}

test('the catalog lists every entry in the served HTML', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Fixture Reader', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Fixture Site', exact: true })).toBeVisible();
    await expect(page.locator('#filter-q')).toBeDisabled();
    await page.locator('.history summary').click();
    await expect(
      page.getByRole('link', { name: 'Retired Fixture Site', exact: true }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});

test('a detail page is readable with JavaScript disabled', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto('/adapters/fixture-reader/versions/1.0.0/');

    // The source view and the download link are the two things a reader needs.
    await expect(page.locator('pre.source')).toBeVisible();
    const download = page.getByRole('link', { name: '下载 JSON' });
    await expect(download).toBeVisible();
    await expect(download).toHaveAttribute(
      'href',
      /^\/packages\/fixture-reader\/1\.0\.0\/[0-9a-f]{64}\.json$/,
    );
  } finally {
    await context.close();
  }
});

test('language links preserve the entry and the original package', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByRole('searchbox', { name: 'Search' }).fill('Fixture Reader');
  await page.getByRole('link', { name: 'Fixture Reader', exact: true }).click();
  await expect(page).toHaveURL(/\/adapters\/fixture-reader\/en\/$/);
  const download = await page.getByRole('link', { name: 'Download JSON' }).getAttribute('href');
  await page.getByRole('link', { name: '中文' }).click();
  await expect(page.getByRole('link', { name: '下载 JSON' })).toHaveAttribute(
    'href',
    download ?? '',
  );
});
