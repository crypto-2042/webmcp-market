import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect, test, type Page } from '@playwright/test';

/**
 * The marketplace as a native WebMCP site.
 *
 * `document.modelContext` exists only in a secure context in a browser that ships WebMCP,
 * so these tests are skipped unless the environment provides one. The skip is explicit and
 * reports what is missing: a silently absent test would look like coverage that is not
 * there.
 *
 * WebMCP needs Chrome 155 or later, launched with the testing flags. See
 * `docs/deployment-runbook.md` for the browser setup.
 */

const TOOL_NAMES = ['search_webmcp', 'get_webmcp'];
const SITE_ACTION_TOOL = 'open_target_site';

test.describe('native WebMCP tools', () => {
  test.skip(
    ({ launchOptions }) =>
      launchOptions.executablePath === undefined || !existsSync(launchOptions.executablePath),
    'Chrome 155 was not found. Set AGENT_TABSET_CHROME_NATIVE to a Chrome 155+ executable ' +
      'to run the native WebMCP tests.',
  );

  test('registers both read-only tools on the catalog page', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const tools = await page.evaluate(async () => {
      const context = document.modelContext;
      if (!context) return [];
      const registered = await context.getTools();
      return registered.map((tool) => ({
        name: tool.name,
        annotations: tool.annotations,
      }));
    });

    expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
    // Both tools only read. A WRITE or CONSEQUENTIAL hint here would misrepresent what
    // calling them does.
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
    }
  });

  test('search returns catalog entries with their declared tools', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const result = await evaluateTool(page, 'search_webmcp', { query: 'Fixture Reader' });

    expect(result['ok']).toBe(true);
    expect(result['totalMatched']).toBeGreaterThan(0);
    const entries = result['entries'] as { entryId: string; kind: string; tools: string[] }[];
    expect(entries.map((entry) => entry.entryId)).toContain('fixture-reader');
    // Tool names are returned with their risk, so a reader can see what a package declares.
    expect(entries[0]?.tools.join(' ')).toContain('READ');
  });

  test('an empty query lists the catalog rather than returning nothing', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const result = await evaluateTool(page, 'search_webmcp', {});
    expect(result['ok']).toBe(true);
    expect(result['totalMatched']).toBeGreaterThan(0);
  });

  test('domain search includes native sites using their reviewed domains', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const result = await evaluateTool(page, 'search_webmcp', { domain: 'example.test' });
    const entries = result['entries'] as { entryId: string; kind: string; domains: string[] }[];
    const native = entries.find((entry) => entry.entryId === 'fixture-site');
    expect(native?.kind).toBe('native');
    expect(native?.domains).toEqual(['example.test']);
  });

  test('sorts by title before applying the limit', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    // The raw index orders fixture-retired-site before fixture-site by id.
    // Title order places Retired Fixture Site after Fixture Site.
    const result = await evaluateTool(page, 'search_webmcp', { limit: 2 });
    const entries = result['entries'] as { entryId: string }[];
    expect(entries.map((entry) => entry.entryId)).toEqual(['fixture-reader', 'fixture-site']);
  });

  test('retries loading the index after a transient failure', async ({ page }) => {
    await page.route('**/catalog/v1/index.json', (route) => route.fulfill({ status: 503 }), {
      times: 1,
    });
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const failed = await evaluateTool(page, 'search_webmcp', {});
    expect(failed['reason']).toBe('catalog_unavailable');

    const recovered = await evaluateTool(page, 'search_webmcp', {});
    expect(recovered['ok']).toBe(true);
    expect(recovered['totalMatched']).toBeGreaterThan(0);
  });

  test('detail returns usage, tools, license and data use', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const result = await evaluateTool(page, 'get_webmcp', { entryId: 'fixture-reader' });

    expect(result['ok']).toBe(true);
    expect(result['title']).toBeTruthy();
    expect(result['recommendedVersion']).toBe('1.0.0');
    expect((result['tools'] as unknown[]).length).toBe(1);
    expect((result['usage'] as unknown[]).length).toBeGreaterThan(0);
    expect(result['license']).toBeTruthy();
    expect(result['dataUseSummary']).toBeTruthy();
  });

  test('an unknown entryId is answered, not thrown', async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const result = await evaluateTool(page, 'get_webmcp', { entryId: 'no-such-entry' });
    expect(result['ok']).toBe(false);
    expect(result['reason']).toBe('not_found');
  });

  test('the tools reject invalid arguments instead of silently widening a query', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    for (const args of [
      { limit: 999 },
      { kind: 'adapters-invalid' },
      { query: { text: 'fixture' } },
      { query: 'fixture', extra: true },
    ]) {
      const result = await evaluateTool(page, 'search_webmcp', args);
      expect(result['ok'], JSON.stringify(args)).toBe(false);
      expect(result['reason'], JSON.stringify(args)).toBe('invalid_arguments');
    }
  });

  test('site pages other than the catalog also expose the tools', async ({ page }) => {
    // The registration lives in the shared entry bundle, so every route has it. A detail
    // page without tools would be a surprising inconsistency for an agent that navigated
    // there directly.
    await page.goto('/guides/get-started/');
    await page.waitForLoadState('networkidle');

    const names = await page.evaluate(async () => {
      const context = document.modelContext;
      if (!context) return [];
      return (await context.getTools()).map((tool) => tool.name);
    });
    for (const name of TOOL_NAMES) expect(names).toContain(name);
    // The action tool is page-scoped: a guide has no site link to activate.
    expect(names).not.toContain(SITE_ACTION_TOOL);
  });

  test('an adapter detail page adds the site action tool as non-read-only', async ({ page }) => {
    await page.goto('/adapters/fixture-reader/');
    await page.waitForLoadState('networkidle');

    const action = await page.evaluate(async () => {
      const context = document.modelContext;
      if (!context) return undefined;
      const tool = (await context.getTools()).find(
        (candidate) => candidate.name === 'open_target_site',
      );
      if (!tool) return undefined;
      return { readOnlyHint: tool.annotations?.readOnlyHint, inputSchema: tool.inputSchema };
    });

    expect(action).toBeDefined();
    // Opening a tab is an action, not a read. Claiming readOnlyHint here would misstate
    // what calling the tool does.
    expect(action?.readOnlyHint).toBe(false);
    // The caller can choose only among the sites the page rendered; the argument is not a
    // free-form URL.
    expect(action?.inputSchema).toMatchObject({
      properties: { site: { enum: ['https://example.test'] } },
    });
  });

  test('the site action tool clicks the link and opens the declared site', async ({
    context,
    page,
  }) => {
    await context.route('https://example.test/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>fixture</title>' }),
    );
    await page.goto('/adapters/fixture-reader/');
    await page.waitForLoadState('networkidle');

    const popupPromise = page.waitForEvent('popup');
    const result = await evaluateTool(page, SITE_ACTION_TOOL, {});

    expect(result['status']).toBe('click_dispatched');
    expect(result['opened']).toBe('unconfirmed');
    expect(result['site']).toBe('https://example.test');
    expect(result['clicked']).toBe(true);
    const popup = await popupPromise;
    await popup.waitForLoadState('domcontentloaded');
    expect(popup.url()).toBe('https://example.test/');
    await popup.close();
  });

  test('a site popup exception permits one unattended WebMCP click', async ({
    baseURL,
    launchOptions,
  }, testInfo) => {
    if (!baseURL) throw new Error('Missing fixture URL');
    const profile = testInfo.outputPath('profile');
    await mkdir(join(profile, 'Default'), { recursive: true });
    const popups = { [new URL(baseURL).origin + ',*']: { setting: 1 } };
    await writeFile(
      join(profile, 'Default', 'Preferences'),
      JSON.stringify({ profile: { content_settings: { exceptions: { popups } } } }),
    );
    const context = await chromium.launchPersistentContext(profile, { ...launchOptions, baseURL });
    try {
      await context.route('https://example.test/**', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<title>fixture</title>' }),
      );
      const page = await context.newPage();
      await page.goto('/adapters/fixture-reader/');
      const [popup, result] = await Promise.all([
        page.waitForEvent('popup', { timeout: 15000 }),
        evaluateTool(page, SITE_ACTION_TOOL, {}, true),
      ]);
      expect(result).toMatchObject({ clicked: true, diagnostics: { userActivation: false } });
      expect(result['status']).toBe('click_dispatched');
      expect(result['opened']).toBe('unconfirmed');
      await expect(page.locator('[data-site-open]')).toHaveAttribute('data-clicks', '1');
      await expect(popup).toHaveURL('https://example.test/');
      expect(context.pages().filter((tab) => tab.url() === popup.url())).toHaveLength(1);
    } finally {
      await context.close();
    }
  });

  test('an unattended click leaves the link ready for a user gesture when Chrome blocks the tab', async ({
    page,
    context,
  }) => {
    await context.route('https://example.test/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>fixture</title>' }),
    );
    const opened: Page[] = [];
    context.on('page', (tab) => opened.push(tab));
    await page.goto('/adapters/fixture-reader/');
    await page.waitForLoadState('networkidle');
    const result = await evaluateTool(page, SITE_ACTION_TOOL, {}, true);
    expect(result).toMatchObject({
      status: 'click_dispatched',
      opened: 'unconfirmed',
      clicked: true,
      diagnostics: {
        visibilityState: expect.any(String),
        hasFocus: expect.any(Boolean),
        userActivation: false,
        hasBeenActive: expect.any(Boolean),
      },
    });
    expect(result).not.toHaveProperty('navigation');
    const link = page.locator('[data-site-open]');
    await expect(link).toHaveAttribute('data-clicks', '1');
    await expect(link).toBeFocused();
    const popupPromise = page.waitForEvent('popup');
    await page.keyboard.press('Enter');
    const popup = await popupPromise;
    await popup.waitForLoadState('domcontentloaded');
    expect(popup.url()).toBe('https://example.test/');
    await expect(link).toHaveAttribute('data-clicks', '2');
    expect(opened.map((tab) => tab.url())).toEqual(['https://example.test/']);
    await popup.close();
  });

  test('the site action tool rejects an origin the page did not declare', async ({ page }) => {
    await page.goto('/adapters/fixture-reader/');
    await page.waitForLoadState('networkidle');

    const result = await evaluateTool(page, SITE_ACTION_TOOL, { site: 'https://nope.test' });
    expect(result['status']).toBe('unknown_site');
    expect(result['reason']).toBe('unknown_site');
    expect(result['availableSites']).toEqual(['https://example.test']);
  });
});

/** Calls a registered tool and parses its JSON result. */
async function evaluateTool(
  page: Page,
  name: string,
  args: Record<string, unknown>,
  waitForExpiry = false,
): Promise<Record<string, unknown>> {
  return page.evaluate(
    async ({ toolName, toolArgs, waitForExpiry }) => {
      if (waitForExpiry) {
        // Playwright evaluation can grant transient activation. Let it expire in this call.
        const link = document.querySelector<HTMLAnchorElement>('[data-site-open]')!;
        let clicks = 0;
        link.addEventListener('click', () => {
          link.setAttribute('data-clicks', String(++clicks));
        });
        while (navigator.userActivation.isActive) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      const context = document.modelContext;
      if (!context) throw new Error('document.modelContext is unavailable');
      const tools = await context.getTools();
      // The exact handle getTools returned: WebMCP brand-checks it and rejects a copy.
      const tool = tools.find((candidate) => candidate.name === toolName);
      if (!tool) throw new Error(`tool ${toolName} is not registered`);
      const raw = await context.executeTool(tool, toolArgs, {
        signal: new AbortController().signal,
      });
      return typeof raw === 'string'
        ? (JSON.parse(raw) as Record<string, unknown>)
        : (raw as Record<string, unknown>);
    },
    { toolName: name, toolArgs: args, waitForExpiry },
  );
}
