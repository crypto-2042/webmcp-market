import { expect, test, type Page } from '@playwright/test';

/**
 * The handoff action and the detail-page status probe in a real browser.
 *
 * The extension is not installed in these tests. Instead, a page-level stub listens for
 * the same `webmcp-marketplace-v1` envelopes the real isolated-world bridge would and
 * answers with the shared response shapes. That exercises the page's real transport,
 * including its source/origin/channel/requestId checks, without a Chrome extension.
 *
 * A simulated bridge is not a substitute for real integration. The page accepts an HTTP
 * origin so a test environment without TLS can exercise this UI; H13/H14 remain simulated
 * until the real loopback or HTTPS run described in docs/deployment-runbook.md is performed.
 */

const PAGE_VERSION = '1.0.0';
const PAGE_DIGEST = '53bbbf0e5c021009d198425e596d4b49c302516422726288676aad242b2a579e';

/** A well-formed `adapter.status` payload. */
const statusOk = (installed: unknown, downloadPermission = true): Record<string, unknown> => ({
  ok: true,
  extensionVersion: '0.8.0',
  downloadPermission,
  installed,
});

const installedRecord = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  version: PAGE_VERSION,
  packageDigest: PAGE_DIGEST,
  enabled: true,
  ...overrides,
});

/** One simulated compatible client. Plain data, so it survives the trip into the page. */
interface StubClient {
  readonly providerId: string;
  readonly clientName: string;
  readonly status?: unknown;
  readonly offer?: unknown;
  readonly statusDelayMs?: number;
  readonly offerDelayMs?: number;
  readonly answerStatus?: boolean;
  readonly answerOffer?: boolean;
  /** Overrides used to prove the page ignores malformed/unsolicited answers. */
  readonly responseRequestId?: string;
  readonly responseChannel?: string;
  readonly responseDirection?: string;
  readonly responsePayload?: unknown;
}

/** Installs one or more simulated bridge clients before the page loads. */
async function installBridgeClients(page: Page, clients: readonly StubClient[]): Promise<void> {
  // The initializers cross into the page as data. Functions and outer variables do not
  // travel with `addInitScript`, so the responder is rebuilt entirely from this array.
  await page.addInitScript((initial: readonly StubClient[]) => {
    const clients = new Map<string, StubClient>();
    const sent: unknown[] = [];
    window.__bridgeSent = sent;
    window.__clients = clients;

    const add = (client: StubClient): void => {
      clients.set(client.providerId, { ...client });
    };
    for (const client of initial) add(client);

    window.__addClient = add;
    window.__setStatus = (providerId: string, status: unknown): void => {
      const client = clients.get(providerId);
      if (client !== undefined) clients.set(providerId, { ...client, status });
    };
    window.__ready = (providerId?: string): void => {
      const client = providerId === undefined ? [...clients.values()][0] : clients.get(providerId);
      if (client === undefined) return;
      window.postMessage(
        {
          channel: 'webmcp-marketplace-v1',
          direction: 'extension-to-page',
          event: 'ready',
          providerId: client.providerId,
          clientName: client.clientName,
        },
        window.location.origin,
      );
    };

    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      if (typeof event.data !== 'object' || event.data === null) return;
      const request = event.data as {
        channel?: unknown;
        direction?: unknown;
        requestId?: unknown;
        providerId?: unknown;
        payload?: { type?: unknown } | null;
      };
      if (request.channel !== 'webmcp-marketplace-v1') return;
      if (request.direction !== 'page-to-extension') return;
      sent.push(event.data);
      if (typeof request.requestId !== 'string') return;
      const type = request.payload?.type;
      if (type !== 'adapter.status' && type !== 'adapter.offer') return;

      for (const client of clients.values()) {
        if (typeof request.providerId === 'string' && request.providerId !== client.providerId) {
          continue;
        }
        if (type === 'adapter.status' && client.answerStatus === false) continue;
        if (type === 'adapter.offer' && client.answerOffer === false) continue;

        // Only page-local values here: a helper from the test scope would not travel
        // with the serialized init script and would throw at the first request.
        const payload =
          type === 'adapter.status'
            ? (client.status ?? {
                ok: true,
                extensionVersion: '0.8.0',
                downloadPermission: true,
                installed: null,
              })
            : (client.offer ?? { ok: true, name: 'Fixture Reader' });
        const respond = (): void => {
          window.postMessage(
            {
              channel: client.responseChannel ?? 'webmcp-marketplace-v1',
              direction: client.responseDirection ?? 'extension-to-page',
              requestId: client.responseRequestId ?? request.requestId,
              providerId: client.providerId,
              clientName: client.clientName,
              payload: client.responsePayload ?? payload,
            },
            window.location.origin,
          );
        };
        const delay = type === 'adapter.status' ? client.statusDelayMs : client.offerDelayMs;
        if (delay !== undefined) setTimeout(respond, delay);
        else respond();
      }
    });
  }, clients);
}

/** The page globals the stub installs. */
declare global {
  interface Window {
    __bridgeSent?: unknown[];
    __clients?: Map<string, StubClient>;
    __addClient?: (client: StubClient) => void;
    __setStatus?: (providerId: string, status: unknown) => void;
    __ready?: (providerId?: string) => void;
  }
}

/** Served by the handoff-mode fixture build. */
const HANDOFF_ROUTE = '/handoff/adapters/fixture-reader/';
const HANDOFF_VERSION_ROUTE = '/handoff/adapters/fixture-reader/versions/1.0.0/';

/**
 * Makes the compiled origin differ from the origin actually serving the page.
 *
 * The handoff fixture is generated with `http://127.0.0.1:4183/`, so the preview server
 * matches it by default. This seam is only used by the origin-mismatch test: a mirror or
 * preview deployment is a different origin and must decline rather than post a bridge
 * request the content script would never receive.
 */
async function misalignOrigin(page: Page): Promise<void> {
  await page.route('**/adapters/**', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /<script type="application\/json" id="market-bootstrap">[^<]*<\/script>/,
      `<script type="application/json" id="market-bootstrap">${JSON.stringify({
        mode: 'handoff',
        siteOrigin: 'http://127.0.0.1:4999/',
      })}</script>`,
    );
    await route.fulfill({ response, body });
  });
}

function bridgeRequestsOfType(sent: readonly unknown[], type: string): Record<string, unknown>[] {
  return sent.filter((message): message is Record<string, unknown> => {
    if (typeof message !== 'object' || message === null) return false;
    if ((message as { direction?: unknown }).direction !== 'page-to-extension') return false;
    const payload = (message as { payload?: unknown }).payload;
    return (
      typeof payload === 'object' &&
      payload !== null &&
      (payload as { type?: unknown }).type === type
    );
  });
}

async function sentMessages(page: Page): Promise<readonly unknown[]> {
  return page.evaluate(() => window.__bridgeSent ?? []);
}

/**
 * Collapses whitespace so the generated HTML and the island's first React render can be
 * compared by what a reader sees. Mirrors the render-parity helper; kept local so this
 * assertion does not depend on that spec's exports.
 */
async function visibleText(page: Page): Promise<string> {
  const parts = await page.evaluate(() => {
    const main = document.querySelector('main');
    if (main === null) return [];
    const clone = main.cloneNode(true) as HTMLElement;
    for (const element of clone.querySelectorAll('noscript')) element.remove();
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

test('offers no handoff in the download-only build', async ({ page }) => {
  // The default fixture build is download-only, so no island is emitted at all: the
  // download path is the only one, and it works.
  await page.goto('/adapters/fixture-reader/');
  await expect(page.locator('[data-island="handoff-button"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: '下载 JSON' })).toBeVisible();
  await expect(page.locator('.handoff-state')).toContainText('download-only');
});

test('refuses handoff when the served origin differs from the compiled one', async ({ page }) => {
  // A mirror or a preview deployment is a different origin. The compiled origin is
  // http://127.0.0.1:4999/ while this page is served from :4183, so the island must
  // decline and must not post a bridge request the content script would never see.
  await installBridgeClients(page, [{ providerId: 'p1', clientName: 'AgentTabset' }]);
  await misalignOrigin(page);
  await page.goto(HANDOFF_ROUTE);
  const state = page.locator('#handoff-state');
  await expect(state).toContainText('来源');
  await expect(state).toContainText('只能下载');
  expect(await sentMessages(page)).toEqual([]);
});

test('H13: the first hydrated paint matches the generated markup', async ({ browser }) => {
  // The probe is a read-only enhancement, not a prerequisite for reading the page. With a
  // deliberately slow bridge answer, the island's first render must still reproduce the
  // generated text: disabled handoff button, download link, and the static guidance.
  const withoutJs = await browser.newContext({ javaScriptEnabled: false });
  const withJs = await browser.newContext();
  try {
    const generated = await withoutJs.newPage();
    await generated.goto(HANDOFF_ROUTE);
    const expected = await visibleText(generated);

    const hydrated = await withJs.newPage();
    await installBridgeClients(hydrated, [
      { providerId: 'p1', clientName: 'AgentTabset', statusDelayMs: 30_000 },
    ]);
    await hydrated.goto(HANDOFF_ROUTE);
    // Wait until the island mounted and actually sent its status request, so this
    // compares a real hydrated render rather than the untouched generated markup.
    await expect.poll(async () => (await sentMessages(hydrated)).length).toBe(1);
    expect(await visibleText(hydrated)).toBe(expected);
  } finally {
    await withoutJs.close();
    await withJs.close();
  }
});

test('H13: hydration preserves the download fallback and addresses the selected client', async ({
  page,
}) => {
  await installBridgeClients(page, [
    { providerId: 'p1', clientName: 'AgentTabset', offer: { ok: true, name: 'Fixture Reader' } },
  ]);
  await page.goto(HANDOFF_ROUTE);

  const download = page.getByRole('link', { name: '下载 JSON' });
  await expect(download).toBeVisible();
  await expect(download).toHaveAttribute(
    'href',
    /^\/packages\/fixture-reader\/1\.0\.0\/[0-9a-f]{64}\.json$/,
  );

  const install = page.getByRole('button', { name: '安装 Adapter' });
  await expect(install).toBeVisible();
  await install.click();
  await expect(page.locator('#handoff-state')).toContainText('设置页');
  await expect(page.locator('#handoff-state')).toContainText('审查');
  await expect(download).toBeVisible();

  // The status discovery and the offer are distinct envelopes. The offer is addressed to
  // the selected provider and carries only the three payload fields the contract allows.
  const sent = await sentMessages(page);
  expect(bridgeRequestsOfType(sent, 'adapter.status')).toHaveLength(1);
  const offers = bridgeRequestsOfType(sent, 'adapter.offer');
  expect(offers).toHaveLength(1);
  const offer = offers[0] ?? {};
  expect(offer['providerId']).toBe('p1');
  const payload = offer['payload'];
  expect(payload).toMatchObject({ type: 'adapter.offer' });
  expect(Object.keys(payload as Record<string, unknown>).sort()).toEqual(['name', 'type', 'url']);
});

test('H13: zero clients offers the extension install path', async ({ page }) => {
  // No simulated client: the page posts one discovery and receives nothing. The reader
  // gets the install link, not a claim that the adapter is not installed.
  await installBridgeClients(page, []);
  await page.goto(HANDOFF_ROUTE);

  const install = page.getByRole('link', { name: '安装 AgentTabset 插件' });
  await expect(install).toBeVisible({ timeout: 5_000 });
  await expect(install).toHaveAttribute('href', 'https://marketplace.test/install');
  await expect(install).toHaveAttribute('target', '_blank');
  await expect(install).toHaveAttribute('rel', /noopener/);
  await expect(install).toHaveAttribute('rel', /noreferrer/);

  await expect(page.getByRole('button', { name: '重新检测' })).toBeVisible();
  await expect(page.locator('#handoff-state')).toContainText('未检测到 AgentTabset 扩展');
  await expect(page.locator('#handoff-state')).not.toContainText('已安装');
  await expect(page.getByRole('link', { name: '下载 JSON' })).toBeVisible();
});

test('H13: one client offers Install Adapter when it reports no local copy', async ({ page }) => {
  await installBridgeClients(page, [{ providerId: 'p1', clientName: 'AgentTabset' }]);
  await page.goto(HANDOFF_ROUTE);

  await expect(page.getByRole('button', { name: '安装 Adapter' })).toBeVisible();
  await expect(page.locator('#handoff-state')).toContainText('未安装');
  await expect(page.getByLabel('客户端')).toHaveCount(0);
});

test('English handoff shows the simulated client response in English', async ({ page }) => {
  await installBridgeClients(page, [{ providerId: 'p1', clientName: 'AgentTabset' }]);
  await page.goto(HANDOFF_ROUTE + 'en/');
  await expect(page.getByRole('button', { name: 'Install adapter' })).toBeVisible();
  await expect(page.locator('#handoff-state')).toContainText('This adapter is not installed.');
  await expect(page.getByRole('link', { name: 'Download JSON' })).toBeVisible();
});

test('H13: warns when the selected client lacks the market download permission', async ({
  page,
}) => {
  await installBridgeClients(page, [
    { providerId: 'p1', clientName: 'AgentTabset', status: statusOk(null, false) },
  ]);
  await page.goto(HANDOFF_ROUTE);

  await expect(page.getByRole('button', { name: '安装 Adapter' })).toBeVisible();
  await expect(page.locator('#handoff-state')).toContainText('Settings');
  await expect(page.locator('#handoff-state')).toContainText('下载权限');
});

test('H13: offers Update Adapter with both versions when the local copy is older', async ({
  page,
}) => {
  await installBridgeClients(page, [
    {
      providerId: 'p1',
      clientName: 'AgentTabset',
      status: statusOk(installedRecord({ version: '0.9.0' })),
    },
  ]);
  await page.goto(HANDOFF_ROUTE);

  await expect(page.getByRole('button', { name: '更新 Adapter（v0.9.0 → v1.0.0）' })).toBeVisible();
  await expect(page.locator('#handoff-state')).toContainText('v0.9.0');
  await expect(page.locator('#handoff-state')).toContainText('v1.0.0');
});

test('H13: a newer local version is a downgrade, with an explicit switch action', async ({
  page,
}) => {
  await installBridgeClients(page, [
    {
      providerId: 'p1',
      clientName: 'AgentTabset',
      status: statusOk(installedRecord({ version: '2.0.0' })),
    },
  ]);
  await page.goto(HANDOFF_ROUTE);

  await expect(page.locator('#handoff-state')).toContainText('已安装更高版本 v2.0.0');
  await expect(page.getByRole('button', { name: '切换至 v1.0.0' })).toBeVisible();
  await expect(page.getByRole('button', { name: '安装 Adapter' })).toHaveCount(0);
});

test('H13: the same version with a different digest offers reinstall', async ({ page }) => {
  await installBridgeClients(page, [
    {
      providerId: 'p1',
      clientName: 'AgentTabset',
      status: statusOk(installedRecord({ packageDigest: 'b'.repeat(64) })),
    },
  ]);
  await page.goto(HANDOFF_ROUTE);

  await expect(page.getByRole('button', { name: '重新安装 v1.0.0' })).toBeVisible();
  await expect(page.locator('#handoff-state')).toContainText('摘要');
});

test('H13: a matching install is shown as installed, with no install action', async ({ page }) => {
  await installBridgeClients(page, [
    { providerId: 'p1', clientName: 'AgentTabset', status: statusOk(installedRecord()) },
  ]);
  await page.goto(HANDOFF_ROUTE);

  await expect(page.locator('#handoff-state')).toContainText('已安装 v1.0.0');
  await expect(page.getByRole('button', { name: '安装 Adapter' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '下载 JSON' })).toBeVisible();
});

test('H13: a disabled installed Adapter points at Settings', async ({ page }) => {
  await installBridgeClients(page, [
    {
      providerId: 'p1',
      clientName: 'AgentTabset',
      status: statusOk(installedRecord({ enabled: false })),
    },
  ]);
  await page.goto(HANDOFF_ROUTE);

  await expect(page.locator('#handoff-state')).toContainText('已停用');
  await expect(page.locator('#handoff-state')).toContainText('Settings');
});

test('H13: a structured refusal is a probe error and keeps the manual offer', async ({ page }) => {
  await installBridgeClients(page, [
    {
      providerId: 'p1',
      clientName: 'AgentTabset',
      status: { ok: false, code: 'ADAPTER_OFFER_REJECTED' },
      offer: { ok: true, name: 'Fixture Reader' },
    },
  ]);
  await page.goto(HANDOFF_ROUTE);

  const manual = page.getByRole('button', { name: '在 AgentTabset 中审查安装' });
  await expect(manual).toBeVisible();
  await expect(page.locator('#handoff-state')).toContainText('无法确认');
  await manual.click();
  await expect(page.locator('#handoff-state')).toContainText('设置页');
  await expect(page.getByRole('link', { name: '下载 JSON' })).toBeVisible();
});

test('H13: malformed and wrong-requestId bridge answers are ignored', async ({ page }) => {
  // A noise client answers with the wrong channel, direction and requestId. It must not
  // be counted at all; the one valid client remains the only provider.
  await installBridgeClients(page, [
    { providerId: 'p1', clientName: 'AgentTabset' },
    {
      providerId: 'noise',
      clientName: 'Noise',
      responseChannel: 'not-the-channel',
    },
    {
      providerId: 'noise2',
      clientName: 'Noise 2',
      responseDirection: 'page-to-extension',
    },
    {
      providerId: 'noise3',
      clientName: 'Noise 3',
      responseRequestId: 'other-request',
    },
  ]);
  await page.goto(HANDOFF_ROUTE);

  await expect(page.getByRole('button', { name: '安装 Adapter' })).toBeVisible();
  await expect(page.getByLabel('客户端')).toHaveCount(0);
  await expect(page.locator('#handoff-state')).not.toContainText('Noise');
});

test('H13: two clients show a selector and target only the selected provider', async ({ page }) => {
  await installBridgeClients(page, [
    { providerId: 'p1', clientName: 'AgentTabset' },
    { providerId: 'p2', clientName: 'My Fork' },
  ]);
  await page.goto(HANDOFF_ROUTE);

  const picker = page.getByLabel('客户端');
  await expect(picker).toBeVisible();
  await expect(picker.locator('option')).toHaveText(['AgentTabset', 'My Fork']);
  await expect(page.getByRole('button', { name: '安装 Adapter' })).toBeVisible();

  // Switch to the second client; the CTA remains install because that client also has no
  // local copy, but the offer must now be addressed to p2.
  await picker.selectOption('p2');
  await page.getByRole('button', { name: '安装 Adapter' }).click();
  await expect(page.locator('#handoff-state')).toContainText('设置页');

  const offers = bridgeRequestsOfType(await sentMessages(page), 'adapter.offer');
  expect(offers).toHaveLength(1);
  expect(offers[0]?.['providerId']).toBe('p2');
});

test('H13: switching clients refreshes the CTA for that client', async ({ page }) => {
  await installBridgeClients(page, [
    { providerId: 'p1', clientName: 'AgentTabset' },
    {
      providerId: 'p2',
      clientName: 'My Fork',
      status: statusOk(installedRecord()),
    },
  ]);
  await page.goto(HANDOFF_ROUTE);

  const picker = page.getByLabel('客户端');
  await expect(page.getByRole('button', { name: '安装 Adapter' })).toBeVisible();
  await picker.selectOption('p2');
  await expect(page.getByRole('button', { name: '安装 Adapter' })).toHaveCount(0);
  await expect(page.locator('#handoff-state')).toContainText('My Fork：已安装 v1.0.0');
});

test('H13: a ready event from a late client triggers a throttled re-probe', async ({ page }) => {
  await installBridgeClients(page, [{ providerId: 'p1', clientName: 'AgentTabset' }]);
  await page.goto(HANDOFF_ROUTE);
  await expect(page.getByRole('button', { name: '安装 Adapter' })).toBeVisible();
  await expect(page.getByLabel('客户端')).toHaveCount(0);

  // Past the 1 s re-probe throttle, a second client announces itself.
  await page.waitForTimeout(1_100);
  await page.evaluate(() => {
    window.__addClient?.({ providerId: 'p2', clientName: 'My Fork' });
    window.__ready?.('p2');
  });

  const picker = page.getByLabel('客户端');
  await expect(picker).toBeVisible();
  await expect(picker.locator('option')).toHaveText(['AgentTabset', 'My Fork']);
});

test('H13: a confirmed install clears the staged review message', async ({ page }) => {
  await installBridgeClients(page, [
    { providerId: 'p1', clientName: 'AgentTabset', offer: { ok: true, name: 'Fixture Reader' } },
  ]);
  await page.goto(HANDOFF_ROUTE);

  // Stage first: the reader sees the "opened Settings for review" copy.
  await page.getByRole('button', { name: '安装 Adapter' }).click();
  await expect(page.locator('#handoff-state')).toContainText('设置页');

  // Then the reader confirms in Settings and returns to the page. The status probe now
  // reports the exact page version and digest, which is newer than the staging outcome.
  await page.evaluate((digest: string) => {
    window.__setStatus?.('p1', {
      ok: true,
      extensionVersion: '0.8.0',
      downloadPermission: true,
      installed: { version: '1.0.0', packageDigest: digest, enabled: true },
    });
  }, PAGE_DIGEST);
  await page.waitForTimeout(1_100);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

  const state = page.locator('#handoff-state');
  await expect(state).toContainText('已安装 v1.0.0');
  await expect(state).not.toContainText('设置页');
  await expect(state).not.toContainText('请确认安装/更新');
  await expect(page.getByRole('button', { name: '安装 Adapter' })).toHaveCount(0);
});

test('H13: visibilitychange re-probes and refreshes the status', async ({ page }) => {
  await installBridgeClients(page, [{ providerId: 'p1', clientName: 'AgentTabset' }]);
  await page.goto(HANDOFF_ROUTE);
  await expect(page.getByRole('button', { name: '安装 Adapter' })).toBeVisible();

  await page.evaluate((digest: string) => {
    window.__setStatus?.('p1', {
      ok: true,
      extensionVersion: '0.8.0',
      downloadPermission: true,
      installed: { version: '1.0.0', packageDigest: digest, enabled: true },
    });
  }, PAGE_DIGEST);

  await page.waitForTimeout(1_100);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#handoff-state')).toContainText('已安装 v1.0.0');
});

test('H13: window focus re-probes after the throttle', async ({ page }) => {
  await installBridgeClients(page, [{ providerId: 'p1', clientName: 'AgentTabset' }]);
  await page.goto(HANDOFF_ROUTE);
  await expect(page.getByRole('button', { name: '安装 Adapter' })).toBeVisible();

  await page.evaluate((digest: string) => {
    window.__setStatus?.('p1', {
      ok: true,
      extensionVersion: '0.8.0',
      downloadPermission: true,
      installed: { version: '1.0.0', packageDigest: digest, enabled: true },
    });
  }, PAGE_DIGEST);

  await page.waitForTimeout(1_100);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#handoff-state')).toContainText('已安装 v1.0.0');
});

test('shows guidance for each offer failure code the contract defines', async ({ browser }) => {
  const cases: readonly [string, RegExp][] = [
    ['HOST_PERMISSION_REQUIRED', /Settings/],
    ['ADAPTER_OFFER_BUSY', /侧栏|面板/],
    ['ADAPTER_OFFER_RATE_LIMITED', /10 秒/],
    ['REQUEST_TIMEOUT', /不确定|面板/],
    ['ADAPTER_INTEGRITY_FAILED', /维护者/],
    ['INVALID_ARGUMENT', /下载 JSON|作者/],
    ['ADAPTER_OFFER_REJECTED', /重试|检查/],
    ['INTERNAL_ERROR', /面板/],
  ];

  for (const [code, pattern] of cases) {
    const page = await browser.newPage();
    try {
      await installBridgeClients(page, [
        {
          providerId: 'p1',
          clientName: 'AgentTabset',
          offer: { ok: false, code },
        },
      ]);
      await page.goto(HANDOFF_ROUTE);
      await page.getByRole('button', { name: '安装 Adapter' }).click();
      await expect(page.locator('#handoff-state'), code).toContainText(pattern);
      // No failure message may imply the package was installed.
      await expect(page.locator('#handoff-state'), code).not.toContainText('已安装');
    } finally {
      await page.close();
    }
  }
});

test('the download link keeps working regardless of the offer state', async ({ page }) => {
  await installBridgeClients(page, [
    {
      providerId: 'p1',
      clientName: 'AgentTabset',
      offer: { ok: false, code: 'INTERNAL_ERROR' },
    },
  ]);
  await page.goto(HANDOFF_ROUTE);
  await page.getByRole('button', { name: '安装 Adapter' }).click();
  await expect(page.locator('#handoff-state')).toContainText('面板');

  // A failed handoff must not remove the fallback the reader still has.
  await expect(page.getByRole('link', { name: '下载 JSON' })).toBeVisible();
});

test('H14: adapter detail and version pages carry build-time identity props but no extension id', async ({
  page,
}) => {
  await installBridgeClients(page, [{ providerId: 'p1', clientName: 'AgentTabset' }]);

  for (const route of [HANDOFF_ROUTE, HANDOFF_VERSION_ROUTE]) {
    await page.goto(route);
    const props = await page.locator('[data-island="handoff-button"]').getAttribute('data-props');
    expect(props, route).not.toBeNull();
    const parsed: unknown = JSON.parse(props ?? '');
    expect(parsed, route).toMatchObject({
      adapterId: 'fixture-reader',
      packageVersion: PAGE_VERSION,
      packageDigest: PAGE_DIGEST,
    });
    expect(parsed as Record<string, unknown>, route).not.toHaveProperty('extensionId');

    const bootstrap = await page.locator('#market-bootstrap').textContent();
    const parsedBootstrap: unknown = JSON.parse(bootstrap ?? '');
    expect(parsedBootstrap, route).toMatchObject({
      mode: 'handoff',
      extensionInstallUrl: 'https://marketplace.test/install',
    });
    expect(parsedBootstrap as Record<string, unknown>, route).not.toHaveProperty('extensionId');
  }
});

test('H14: the home and Native pages never post bridge messages', async ({ page }) => {
  // If a future change mounted the island on a non-detail route, this would post a status
  // request from a page the bridge is not injected on. The requirement is stronger: no
  // bridge message is attempted at all.
  await installBridgeClients(page, [{ providerId: 'p1', clientName: 'AgentTabset' }]);

  for (const route of ['/handoff/', '/handoff/sites/fixture-site/']) {
    await page.goto(route);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('[data-island="handoff-button"]'), route).toHaveCount(0);
    expect(await sentMessages(page), route).toEqual([]);
  }
});

test('H14: the handoff detail page runs under the CSP without violations', async ({ page }) => {
  await installBridgeClients(page, [{ providerId: 'p1', clientName: 'AgentTabset' }]);
  const violations: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  page.on('pageerror', (error) => violations.push(String(error)));

  await page.goto(HANDOFF_ROUTE);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('button', { name: '安装 Adapter' })).toBeVisible();

  expect(violations).toEqual([]);
});
