import {
  expect,
  type BrowserContext,
  type Locator,
  type Page,
  type Worker,
} from '@playwright/test';

/**
 * Extension interactions the integration test needs.
 *
 * These mirror the interactions the extension's own end-to-end tests perform: pairing is
 * the Settings configuration channel, and site access is reviewed beside the task tab. Driving
 * the real UI is the point: a test that wrote pairing or permission state directly would
 * skip the code path users take and could pass while it is broken.
 */

/**
 * Returns a service worker whose extension APIs are usable.
 *
 * `serviceWorkers()[0]` can hand back a worker that is still starting, where
 * `chrome.storage` is not yet bound. Polling for a worker that can answer is what makes
 * the rest of the test deterministic.
 */
export async function readyWorker(
  context: { serviceWorkers(): Worker[]; waitForEvent(name: 'serviceworker'): Promise<Worker> },
  timeoutMs = 30_000,
): Promise<Worker> {
  let found: Worker | undefined;
  await expect
    .poll(
      async () => {
        for (const candidate of context.serviceWorkers()) {
          try {
            if ((await candidate.evaluate('typeof chrome.runtime.id')) === 'string') {
              found = candidate;
              return true;
            }
          } catch {
            // A worker mid-teardown cannot evaluate; try the next one.
          }
        }
        return false;
      },
      { timeout: timeoutMs },
    )
    .toBe(true);
  if (found === undefined) throw new Error('No usable service worker');
  return found;
}

/**
 * Opens the extension's options page.
 *
 * Settings is its own document in the current extension (`options.html`), not an overlay
 * inside the side panel; the panel's gear button calls `openOptionsPage`. Navigating
 * directly keeps the test deterministic while still exercising the production page.
 */
export async function openSettings(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole('region', { name: 'Gateway', exact: true })).toBeVisible({
    timeout: 15_000,
  });
  return page;
}

/**
 * Seeds a host permission through Chrome's own extension API.
 *
 * The production paths call `chrome.permissions.request`, which opens a native dialog an
 * automated browser cannot answer. The grant itself is Chrome's; only the dialog is
 * bypassed.
 */
export async function grantHostPermission(
  context: BrowserContext,
  extensionId: string,
  pattern: string,
): Promise<void> {
  const manager = await context.newPage();
  await manager.goto(`chrome://extensions/?id=${extensionId}`);
  await manager.locator('extensions-manager').waitFor();
  await manager.evaluate(
    `chrome.developerPrivate.addHostPermission(${JSON.stringify(extensionId)}, ${JSON.stringify(pattern)})`,
  );
  await manager.close();
}

/**
 * Use the same Settings channel as upstream's pairByFile. Automatic discovery
 * can select a different local Gateway instead of the isolated test process.
 */
export async function pairWithLocalGateway(
  settings: Page,
  config: { extensionId: string; port: number; secret: string },
): Promise<void> {
  const response: unknown = await settings.evaluate(
    `chrome.runtime.sendMessage(${JSON.stringify({ method: 'panel.configure', settings: config })})`,
  );
  expect(response).toMatchObject({ ok: true });
  await expect(settings.getByLabel(`Gateway ${config.port}`, { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await settings.close();
}

/** Expands a task card's detail section. */
export async function showTaskDetails(card: Locator): Promise<void> {
  const overview = card.getByLabel('Task overview');
  if (!(await overview.isVisible())) {
    await card
      .getByRole('button', { name: 'Task details', exact: true })
      .click({ timeout: 15_000 });
    await expect(overview).toBeVisible({ timeout: 15_000 });
  }
}
