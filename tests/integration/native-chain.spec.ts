import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { GatewayClient } from './gateway-client.ts';
import {
  grantHostPermission,
  openSettings,
  pairWithLocalGateway,
  readyWorker,
  showTaskDetails,
} from './panel-helpers.ts';

/**
 * The market page and the real extension, end to end.
 *
 * This is the only test in this repository that exercises the actual chain:
 *
 *   MCP client → gateway → extension worker → Task-owned tab → document.modelContext
 *             → the marketplace's own search_webmcp / get_webmcp tools
 *
 * Everything before the page is the real extension from the pinned revision. Nothing is
 * stubbed: the tools in the assertion are the ones `apps/web` registers.
 *
 * It needs artifacts that are built, not committed:
 *
 *   - the extension bundle at $AGENT_TABSET_SOURCE_DIR/apps/extension/.output/chrome-mv3-dev-market
 *   - the gateway CLI at $AGENT_TABSET_SOURCE_DIR/apps/gateway/dist/cli.js
 *   - Chrome 155 or later, which is the first browser that exposes `document.modelContext`
 *
 * Absent any of those the test skips with the reason, rather than passing silently.
 */

const SOURCE_DIR = process.env['AGENT_TABSET_SOURCE_DIR'] ?? '';
const EXTENSION = join(SOURCE_DIR, 'apps', 'extension', '.output', 'chrome-mv3-dev-market');
const GATEWAY = join(SOURCE_DIR, 'apps', 'gateway', 'dist', 'cli.js');
const BROWSER = process.env['AGENT_TABSET_CHROME_NATIVE'] ?? chromium.executablePath();

function missingArtifact(): string | undefined {
  if (SOURCE_DIR === '') return 'AGENT_TABSET_SOURCE_DIR is not set';
  if (!existsSync(EXTENSION)) return `extension bundle not built: ${EXTENSION}`;
  if (!existsSync(GATEWAY)) return `gateway CLI not built: ${GATEWAY}`;
  if (!existsSync(BROWSER)) return `Chrome 155+ not found: ${BROWSER}`;
  return undefined;
}

const missing = missingArtifact();

test.describe('native WebMCP chain through the real extension', () => {
  test.skip(missing !== undefined, missing ?? '');

  test('the extension discovers and calls this page’s tools', async ({}, testInfo) => {
    // The whole chain involves a browser launch, a gateway process and a pairing round
    // trip, so the default timeout is not enough headroom on a cold start.
    testInfo.setTimeout(180_000);

    const directory = await mkdtemp(join(tmpdir(), 'market-native-chain-'));
    const fixtureServer = await startFixtureServer();
    // `localhost` (not the loopback IP) keeps the fixture origin distinct from the
    // gateway's pairing permission, which is `http://127.0.0.1/*`. Without that
    // separation, pairing would silently grant site access too and the
    // HOST_PERMISSION_REQUIRED assertion below could never be observed. Both are secure
    // contexts, so `document.modelContext` is available either way.
    const origin = `http://localhost:${fixtureServer.port}`;

    // The extension is copied so a launch cannot be affected by a concurrent build.
    const extensionPath = join(directory, 'extension');
    await cp(EXTENSION, extensionPath, { recursive: true });

    let client: GatewayClient | undefined;
    let context: BrowserContext | undefined;
    try {
      const launched = await chromium.launchPersistentContext(join(directory, 'profile'), {
        executablePath: BROWSER,
        headless: true,
        args: [
          `--disable-extensions-except=${extensionPath}`,
          `--load-extension=${extensionPath}`,
          // Without these the browser has no modelContext at all.
          '--enable-features=WebMCPTesting',
          '--enable-blink-features=WebMCP',
        ],
      });

      // Bound to a non-optional const so the closures below (expect.poll, the helpers) do
      // not lose the narrowing that the assignment inside the try established.
      context = launched;
      const worker = await readyWorker(launched);
      const extensionId = new URL(worker.url()).hostname;

      const gatewayPort = await freePort();
      const configPath = join(directory, 'gateway.json');
      const gatewaySettings = {
        extensionId,
        port: gatewayPort,
        secret: randomBytes(32).toString('hex'),
      };
      await writeFile(configPath, JSON.stringify(gatewaySettings), { mode: 0o600 });

      client = new GatewayClient(GATEWAY, configPath);
      await client.initialize();

      // Pair the isolated Gateway through Settings. The loopback grant normally
      // comes from Chrome's native permission dialog, which automation cannot answer, so
      // it is seeded first; the pairing request itself is the production
      // `panel.configure` path.
      await grantHostPermission(launched, extensionId, 'http://127.0.0.1/*');
      const settings = await openSettings(launched, extensionId);
      await pairWithLocalGateway(settings, gatewaySettings);

      const panel = await launched.newPage();
      await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);

      // Tasks is the panel's normal surface; there is no top-level tab to select unless
      // Debug mode adds the developer views.
      await expect
        .poll(async () => JSON.stringify(await client?.call('browser_task_list', {})), {
          timeout: 20_000,
        })
        .toBe('{"tasks":[]}');

      // TaskResultSchema is `{ task: { id, ... } }`.
      const created = asRecord(
        await client.call('browser_task_create', { title: 'Market native' }),
      );
      const taskId = requireString(asRecord(created.task).id, 'task id');

      // TabResultSchema is `{ tab: { taskId, tabId, ... } }`.
      const opened = asRecord(await client.call('browser_tab_open', { taskId, url: `${origin}/` }));
      // A Chrome tab id is a number, unlike the string ids for tasks and connections.
      const tabId = requireNumber(asRecord(opened.tab).tabId, 'tab id');

      // The tab is created asynchronously, so the page list needs a moment to include it.
      await expect
        .poll(() => launched.pages().some((candidate) => candidate.url() === `${origin}/`), {
          timeout: 15_000,
        })
        .toBe(true);

      // Discovery is refused until the user grants site access: the native provider runs
      // in the page, so the extension needs the host permission first.
      expect(await client.call('browser_webmcp_discover', { taskId, tabId })).toMatchObject({
        code: 'HOST_PERMISSION_REQUIRED',
      });

      await grantSiteAccess({ context: launched, panel, taskId, tabId, extensionId });

      await expect
        .poll(
          async () =>
            JSON.stringify(await client?.call('browser_webmcp_discover', { taskId, tabId })),
          { timeout: 20_000 },
        )
        .toContain('search_webmcp');

      // ToolListResultSchema is `{ tools: [...] }`.
      const listing = asRecord(await client.call('browser_webmcp_discover', { taskId, tabId }));
      const tools = Array.isArray(listing.tools) ? listing.tools : [];
      const descriptors = new Map<string, string>();
      for (const tool of tools) {
        const record = asRecord(tool);
        const name = requireString(record.name, 'tool name');
        // `browser_webmcp_call` takes the descriptor's opaque `id`, not its name.
        descriptors.set(name, requireString(record.id, `id for ${name}`));
        // A tool surfaced with the wrong risk would let a reader believe a read is a write,
        // or the reverse.
        expect(asRecord(record.annotations).readOnlyHint, name).toBe(true);
      }
      expect([...descriptors.keys()].sort()).toEqual(['get_webmcp', 'search_webmcp']);

      // Calling through the extension must return the same data the page's own test saw.
      const searchResult = asRecord(
        await client.call('browser_webmcp_call', {
          taskId,
          tabId,
          toolId: descriptors.get('search_webmcp'),
          arguments: { query: 'Fixture Reader' },
        }),
      );
      const payload = parseToolPayload(searchResult);
      expect(payload['ok']).toBe(true);
      const entries = Array.isArray(payload['entries']) ? payload['entries'] : [];
      expect(entries.map((entry) => asRecord(entry).entryId)).toContain('fixture-reader');

      const detail = parseToolPayload(
        asRecord(
          await client.call('browser_webmcp_call', {
            taskId,
            tabId,
            toolId: descriptors.get('get_webmcp'),
            arguments: { entryId: 'fixture-reader' },
          }),
        ),
      );
      expect(detail['ok']).toBe(true);
      expect(detail['title']).toBeTruthy();
      expect(detail['recommendedVersion']).toBe('1.0.0');

      // Adapter detail pages add the action tool. It must survive the real extension's
      // discovery and call path too, not just a direct document.modelContext invocation.
      const adapter = asRecord(
        await client.call('browser_tab_open', {
          taskId,
          url: `${origin}/adapters/fixture-reader/`,
        }),
      );
      const adapterTabId = requireNumber(asRecord(adapter.tab).tabId, 'adapter tab id');
      await expect
        .poll(
          () =>
            launched
              .pages()
              .some((candidate) => candidate.url() === `${origin}/adapters/fixture-reader/`),
          { timeout: 15_000 },
        )
        .toBe(true);

      await expect
        .poll(
          async () =>
            JSON.stringify(
              await client?.call('browser_webmcp_discover', { taskId, tabId: adapterTabId }),
            ),
          { timeout: 20_000 },
        )
        .toContain('open_target_site');

      const adapterListing = asRecord(
        await client.call('browser_webmcp_discover', { taskId, tabId: adapterTabId }),
      );
      let actionTool: Record<string, unknown> | undefined;
      for (const tool of Array.isArray(adapterListing.tools) ? adapterListing.tools : []) {
        const record = asRecord(tool);
        if (record['name'] === 'open_target_site') actionTool = record;
      }
      if (actionTool === undefined) throw new Error('open_target_site was not discovered');
      const action = asRecord(
        await client.call('browser_webmcp_call', {
          taskId,
          tabId: adapterTabId,
          toolId: requireString(actionTool['id'], 'action tool id'),
          arguments: {},
        }),
      );
      const actionPayload = parseToolPayload(action);
      // The page itself cannot observe whether the browser accepted the new tab. The
      // extension may report an openedTab separately; this tool result must not claim it.
      expect(actionPayload['status']).toBe('click_dispatched');
      expect(actionPayload['opened']).toBe('unconfirmed');
    } finally {
      await client?.close();
      await context?.close();
      await fixtureServer.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
});

/** Grants site access through the panel review, seeding only the native permission. */
async function grantSiteAccess(input: {
  context: BrowserContext;
  panel: Page;
  taskId: string;
  tabId: number;
  extensionId: string;
}): Promise<void> {
  const { context, panel, taskId, tabId, extensionId } = input;
  await showTaskDetails(panel.locator(`#task-${taskId}`));

  const siteAccess = panel.getByLabel(`Site access ${tabId}`, { exact: true });
  await siteAccess.getByRole('button', { name: 'Review site access', exact: true }).click();
  await expect(siteAccess).toContainText('all ports');

  // Seed the grant through Chrome's own settings API. The panel's own button is the
  // production path; this only stands in for the native permission dialog, which cannot
  // be driven from an automated browser. The fixture serves from `localhost`, so this
  // is a different pattern from the gateway's `127.0.0.1` pairing grant.
  await grantHostPermission(context, extensionId, 'http://localhost/*');

  await siteAccess.getByRole('button', { name: 'Grant reviewed site access', exact: true }).click();
  await expect(siteAccess).toHaveCount(0);
}

/**
 * Reads the tool's JSON out of a `browser_webmcp_call` result.
 *
 * `ToolCallResultSchema` is a variant on `status`: a completed call carries the tool's
 * return value in `value`, a navigation-triggered call carries none, and an accepted
 * operation carries a receipt instead. Only the first is a tool result, and treating the
 * other two as one would misreport what happened.
 */
function parseToolPayload(result: Record<string, unknown>): Record<string, unknown> {
  const status = result['status'];
  if (status !== 'completed') {
    throw new Error(`Tool call did not complete: ${JSON.stringify(result).slice(0, 400)}`);
  }
  const value = result['value'];
  if (typeof value === 'string') return JSON.parse(value) as Record<string, unknown>;
  return asRecord(value);
}

/** Narrows an id from a tool result; a missing id would make every later call meaningless. */
function requireString(value: unknown, label: string): string {
  if (typeof value !== 'string' || value === '') throw new Error(`Expected a ${label}`);
  return value;
}

/** Chrome tab ids are numbers; treating one as a string would silently break lookups. */
function requireNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error(`Expected a numeric ${label}`);
  }
  return value;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null) return value as Record<string, unknown>;
  throw new Error(`Expected an object, received ${typeof value}`);
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No port');
  await new Promise<void>((done) => server.close(() => done()));
  return address.port;
}

/**
 * Serves the fixture build.
 *
 * `127.0.0.1` is a secure context in Chrome, so `document.modelContext` exists without
 * HTTPS. That is what makes this chain testable here at all.
 */
async function startFixtureServer(): Promise<{ port: number; close: () => Promise<void> }> {
  // Namespaces rather than destructured methods: `stat` and friends are called with the
  // module as `this`, and detaching them is both a lint error and a real hazard.
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const http = await import('node:http');

  const root = resolve('.generated/sites/fixture');
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
  };

  const server = http.createServer((request, response) => {
    void (async () => {
      let pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://host').pathname);
      if (pathname.endsWith('/')) pathname += 'index.html';
      try {
        const file = path.join(root, path.normalize(pathname));
        await fs.stat(file);
        response.writeHead(200, {
          'Content-Type': types[path.extname(file)] ?? 'application/octet-stream',
        });
        response.end(await fs.readFile(file));
      } catch {
        response.writeHead(404).end('not found');
      }
    })();
  });

  // Bind the hostname the test navigates to, so `localhost` resolves to this server
  // without relying on a particular loopback alias.
  await new Promise<void>((done) => server.listen(0, 'localhost', done));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('No address');
  return {
    port: address.port,
    close: async () => {
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}
