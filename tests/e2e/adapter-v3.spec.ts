import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/**
 * V3 catalog pages: signature status, capabilities, path templates, expandable schemas
 * and the version-to-version review diff. The fixture has an unsigned 2.0.0 release and
 * a signed 3.0.0 release.
 */

const release3 = JSON.parse(
  readFileSync('tests/fixtures/catalog/releases/fixture-v3-reader/3.0.0/release.json', 'utf8'),
) as { manifest: { publisher: { publicKey: string } } };

test('shows V3 signature, capabilities, path templates and schemas without JavaScript', async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto('/adapters/fixture-v3-reader/');
    await expect(page.getByRole('heading', { name: '能力、签名与主机授权' })).toBeVisible();
    await expect(page.getByText('已签名（Ed25519）')).toBeVisible();
    await expect(page.getByText(release3.manifest.publisher.publicKey)).toBeVisible();
    await expect(page.getByText('https://v3.example.test:8443').first()).toBeVisible();
    // The Chrome host grant is listed separately from the declared network origin.
    await expect(page.locator('.host-permissions')).toContainText('https://v3.example.test/*');
    await expect(page.getByText('/entries/:id').first()).toBeVisible();
    await expect(page.getByText('Read entry title')).toBeVisible();
    await expect(page.getByText('Click the page-provided entry link.')).toBeVisible();
    await expect(page.locator('details.schema-details summary').first()).toContainText(
      '输入 Schema',
    );
  } finally {
    await context.close();
  }
});

test('labels an unsigned V3 release as unsigned', async ({ page }) => {
  await page.goto('/adapters/fixture-v3-reader/versions/2.0.0/');
  await expect(page.getByText('发布者签名：未签名')).toBeVisible();
});

test('shows the version comparison for source, routes, network and tool semantics', async ({
  page,
}) => {
  await page.goto('/adapters/fixture-v3-reader/versions/3.0.0/');
  await expect(page.getByRole('heading', { name: '与 v2.0.0 的差异' })).toBeVisible();
  const comparison = page.locator('section[aria-labelledby="compare-heading"]');
  await expect(comparison).toContainText('目标来源新增 https://v3.example.test:8443');
  await expect(comparison).toContainText('网络目标新增 https://v3.example.test:8443');
  await expect(comparison).toContainText('工具 read_title 页面范围：/items/:id → /entries/:id');
  await expect(comparison).toContainText('新增工具 open_item');
  await expect(comparison).toContainText('签名状态：未签名 → 已签名');
});
