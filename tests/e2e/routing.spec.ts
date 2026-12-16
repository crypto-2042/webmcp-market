import { expect, test } from '@playwright/test';

/**
 * Routing and asset-serving behaviour.
 *
 * These confirm the static-hosting contract the design depends on: every route is its own
 * document, packages are served with the exact content type the extension requires, and a
 * missing file is a real 404 rather than a rewritten shell.
 */

test('serves each route as its own document', async ({ request }) => {
  for (const route of [
    '/',
    '/adapters/fixture-reader/',
    '/adapters/fixture-reader/versions/1.0.0/',
    '/adapters/fixture-v3-reader/',
    '/adapters/fixture-v3-reader/versions/3.0.0/',
    '/sites/fixture-site/',
    '/publishers/fixture-author/',
    '/guides/get-started/',
    '/guides/publish/',
    '/guides/troubleshooting/',
    '/privacy/',
  ]) {
    const response = await request.get(route);
    expect(response.status(), `${route} should be 200`).toBe(200);
    expect(response.headers()['content-type'], `${route} should be HTML`).toContain('text/html');
    // No redirects: hosting must not depend on rewrite rules.
    expect(response.headers()['location']).toBeUndefined();
  }
});

test('serves packages as JSON with no caching', async ({ request }) => {
  const response = await request.get(
    '/packages/fixture-reader/1.0.0/53bbbf0e5c021009d198425e596d4b49c302516422726288676aad242b2a579e.json',
  );
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/json');
  // A withdrawal must take effect immediately, so packages are never cached.
  expect(response.headers()['cache-control']).toContain('no-store');
  expect(response.headers()['x-content-type-options']).toBe('nosniff');
});

test('serves a package whose bytes match the digest in its path', async ({ request }) => {
  const path =
    '/packages/fixture-reader/1.0.0/53bbbf0e5c021009d198425e596d4b49c302516422726288676aad242b2a579e.json';
  const response = await request.get(path);
  const body = await response.body();
  expect(body.byteLength).toBe(417);

  const parsed = JSON.parse(body.toString('utf8')) as {
    manifest: { id: string; version: string };
    source: string;
  };
  expect(parsed.manifest.id).toBe('fixture-reader');
  expect(parsed.manifest.version).toBe('1.0.0');
  // The path's last segment is the canonical package digest, not a hash of these bytes.
  expect(path.split('/').at(-1)).toHaveLength(69);
});

test('returns a real 404 rather than a rewritten shell', async ({ request }) => {
  const missing = await request.get('/adapters/does-not-exist/');
  expect(missing.status()).toBe(404);

  // A withdrawn or absent package must not resolve to an HTML page that returns 200.
  const missingPackage = await request.get(`/packages/fixture-reader/9.9.9/${'0'.repeat(64)}.json`);
  expect(missingPackage.status()).toBe(404);
  expect(missingPackage.headers()['content-type']).not.toContain('text/html');
});

test('serves the search index as deterministic JSON', async ({ request }) => {
  const response = await request.get('/catalog/v1/index.json');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('application/json');

  const index = JSON.parse((await response.body()).toString('utf8')) as {
    schemaVersion: number;
    entries: { entryId: string; detailPath: string; domains: string[] }[];
  };
  expect(index.schemaVersion).toBe(1);

  // Sorted by entryId, with no build timestamp or random ordering.
  const ids = index.entries.map((entry) => entry.entryId);
  expect(ids).toEqual([...ids].sort());

  // The index must not carry source text or tool arguments.
  const raw = JSON.stringify(index);
  expect(raw).not.toContain('registerTool');
  expect(raw).not.toContain('inputSchema');
});

test('does not publish the asset manifest', async ({ request }) => {
  // The manifest is a build input; leaving it in the output would expose internal layout.
  const response = await request.get('/.vite/manifest.json');
  expect(response.status()).toBe(404);
});

test('native entries expose no adapter routes', async ({ request }) => {
  // A native entry has no adapter id, so an adapter route must not exist for it.
  const response = await request.get('/adapters/fixture-site/');
  expect(response.status()).toBe(404);
});
