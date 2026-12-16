import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { loadCatalog } from '../../../scripts/catalog-loader.ts';
import {
  domainsFromManifest,
  originsFromManifest,
  type ManifestShape,
} from '../../../packages/catalog/src/index.ts';
import {
  hasAdapterManifestV2,
  loadUpstreamProtocol,
  type UpstreamProtocol,
} from '../../../packages/contracts/src/index.ts';

/**
 * These tests read the real reviewed checkout and the shared upstream schemas. A
 * hand-built replacement for `parseAdapterBundle` would prove nothing here: the whole
 * point of the bridge is that the marketplace and the extension agree on one
 * implementation, so the tests use that same implementation.
 */
const FIXTURES = 'tests/fixtures/catalog';
/**
 * Deliberately far in the future.
 *
 * The loader rejects a `publishedAt` after the build time, so a fixed past date would make
 * these tests fail each time a fixture is added. Only the future-date check is tested with
 * a pinned time, and it passes an explicit one.
 */
const BUILD_TIME = new Date('2099-01-01T00:00:00.000Z');

let protocol: UpstreamProtocol;

beforeAll(async () => {
  protocol = await loadUpstreamProtocol();
});

async function loadFrom(contentDir: string) {
  return loadCatalog({ contentDir, tagVocabulary: [], protocol, buildTime: BUILD_TIME });
}

/** Copies the fixtures so a test can mutate them without touching the repository. */
async function scratchCopy(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'catalog-'));
  await cp(FIXTURES, dir, { recursive: true });
  return dir;
}

const codes = (issues: readonly { code: string }[]) => issues.map((i) => i.code);

describe('v2 fixture catalog', () => {
  test('accepts a single-origin package and exposes its page scope', async () => {
    const catalog = await loadFrom('tests/fixtures/catalog-v2');
    if (!hasAdapterManifestV2(protocol)) {
      // This fixture is intentionally v2. On the current v1-only lock it must be
      // rejected as an invalid package, not silently accepted by a second schema.
      expect(codes(catalog.issues)).toContain('PACKAGE_INVALID');
      return;
    }
    expect(catalog.issues).toEqual([]);
    const release = catalog.releases.find((item) => item.adapterId === 'fixture-reader-v2');
    expect(release?.manifest).toMatchObject({
      schemaVersion: 2,
      origin: 'https://example.test:8443',
      tools: [
        { name: 'read_title', risk: 'READ' },
        { name: 'read_path', risk: 'READ', pathMatches: '^/browse/[^/]+$' },
      ],
    });
    expect(release?.manifest).not.toHaveProperty('matches');
    expect(release?.packagePath).toBe(
      `/packages/fixture-reader-v2/2.0.0/${release?.packageDigest ?? ''}.json`,
    );
    const manifest = release?.manifest as ManifestShape;
    expect(domainsFromManifest(manifest)).toEqual(['example.test']);
    expect(originsFromManifest(manifest)).toEqual(['https://example.test:8443']);
  });
});

describe('fixture catalog', () => {
  test('validates without issues', async () => {
    const catalog = await loadFrom(FIXTURES);
    expect(catalog.issues).toEqual([]);
    // Non-empty rather than an exact count: these assertions are about the fixtures being
    // internally consistent, and pinning the numbers makes every added fixture a failure.
    expect(catalog.entries.length).toBeGreaterThan(0);
    expect(catalog.publishers.length).toBeGreaterThan(0);
    expect(catalog.releases.length).toBeGreaterThan(0);
  });

  test('derives the manifest from the package rather than the record', async () => {
    const catalog = await loadFrom(FIXTURES);
    const release = catalog.releases[0];
    expect(release?.manifest).toMatchObject({
      id: 'fixture-reader',
      version: '1.0.0',
      matches: ['https://example.test/*'],
    });
  });

  test('records a package path that matches the computed digest', async () => {
    const catalog = await loadFrom(FIXTURES);
    const release = catalog.releases[0];
    expect(release?.packagePath).toBe(
      `/packages/fixture-reader/1.0.0/${release?.packageDigest ?? ''}.json`,
    );
    // The extension only accepts a 64-hex digest followed by `.json` in the last segment.
    expect(release?.packagePath.split('/').at(-1)).toHaveLength(69);
  });

  test('requires ownership for adapters', async () => {
    const dir = await scratchCopy();
    await rm(join(dir, 'ownership.json'));
    expect(codes((await loadFrom(dir)).issues)).toContain('OWNERSHIP_MISSING');
  });

  test('requires ownership and the entry to agree on the publisher', async () => {
    const dir = await scratchCopy();
    const path = join(dir, 'ownership.json');
    const ownership = JSON.parse(await readFile(path, 'utf8')) as {
      owners: { adapterId: string; publisherId: string; contributorAccounts: string[] }[];
    };
    const owner = ownership.owners[0];
    if (owner === undefined) throw new Error('fixture has no owner');
    owner.publisherId = 'other-publisher';
    await writeFile(path, JSON.stringify(ownership));

    const issues = (await loadFrom(dir)).issues;
    expect(codes(issues)).toContain('OWNERSHIP_PUBLISHER_MISMATCH');
    expect(codes(issues)).toContain('OWNERSHIP_UNKNOWN_PUBLISHER');
  });
});

describe('digest binding', () => {
  test('rejects a package whose source bytes changed while the version did not', async () => {
    const dir = await scratchCopy();
    const path = join(dir, 'releases/fixture-reader/1.0.0/package.json');
    const pack = JSON.parse(await readFile(path, 'utf8')) as { source: string };
    pack.source += '\n// injected';
    await writeFile(path, JSON.stringify(pack, null, 2));

    const catalog = await loadFrom(dir);
    expect(codes(catalog.issues)).toContain('SOURCE_DIGEST_MISMATCH');
    expect(codes(catalog.issues)).toContain('PACKAGE_DIGEST_MISMATCH');
  });

  test('does not change the digest when only the JSON formatting changes', async () => {
    const dir = await scratchCopy();
    const path = join(dir, 'releases/fixture-reader/1.0.0/package.json');
    const pack: unknown = JSON.parse(await readFile(path, 'utf8'));
    // Reformat with different indentation and key order.
    await writeFile(path, JSON.stringify(pack, null, 8));

    const catalog = await loadFrom(dir);
    // Canonical digest comes from the parsed manifest plus the source string, so
    // whitespace in the container file is not part of the identity.
    expect(codes(catalog.issues)).not.toContain('PACKAGE_DIGEST_MISMATCH');
    expect(catalog.issues).toEqual([]);
  });

  test('rejects a package whose manifest disagrees with its directory', async () => {
    const dir = await scratchCopy();
    const path = join(dir, 'releases/fixture-reader/1.0.0/package.json');
    const pack = JSON.parse(await readFile(path, 'utf8')) as { manifest: { version: string } };
    pack.manifest.version = '2.0.0';
    await writeFile(path, JSON.stringify(pack, null, 2));

    const catalog = await loadFrom(dir);
    expect(codes(catalog.issues)).toContain('PACKAGE_IDENTITY_MISMATCH');
  });

  test('rejects a package that exceeds the shared size limit', async () => {
    const dir = await scratchCopy();
    const path = join(dir, 'releases/fixture-reader/1.0.0/package.json');
    const pack = JSON.parse(await readFile(path, 'utf8')) as { source: string };
    pack.source = `/*${'x'.repeat(300 * 1024)}*/`;
    await writeFile(path, JSON.stringify(pack, null, 2));

    const catalog = await loadFrom(dir);
    expect(codes(catalog.issues)).toContain('PACKAGE_INVALID');
  });

  test('rejects a package whose entry is not index.js', async () => {
    const dir = await scratchCopy();
    const path = join(dir, 'releases/fixture-reader/1.0.0/package.json');
    const pack = JSON.parse(await readFile(path, 'utf8')) as { manifest: { entry: string } };
    pack.manifest.entry = 'main.js';
    await writeFile(path, JSON.stringify(pack, null, 2));

    const catalog = await loadFrom(dir);
    expect(codes(catalog.issues)).toContain('PACKAGE_INVALID');
  });
});

describe('filename and identity agreement', () => {
  test('rejects an entry file named after a different entry', async () => {
    const dir = await scratchCopy();
    await cp(join(dir, 'entries/fixture-site.json'), join(dir, 'entries/wrong-name.json'));

    const catalog = await loadFrom(dir);
    expect(codes(catalog.issues)).toContain('ENTRY_FILENAME_MISMATCH');
  });

  test('rejects a publisher file named after a different publisher', async () => {
    const dir = await scratchCopy();
    await cp(join(dir, 'publishers/fixture-author.json'), join(dir, 'publishers/other.json'));

    const catalog = await loadFrom(dir);
    expect(codes(catalog.issues)).toContain('PUBLISHER_FILENAME_MISMATCH');
  });
});

describe('malformed input is reported, not thrown', () => {
  test('rejects an unknown kind with a specific code', async () => {
    const dir = await scratchCopy();
    await writeFile(
      join(dir, 'entries/broken.json'),
      JSON.stringify({ schemaVersion: 1, entryId: 'broken', kind: 'plugin' }),
    );

    const catalog = await loadFrom(dir);
    expect(codes(catalog.issues)).toContain('ENTRY_KIND_UNKNOWN');
  });

  test('rejects an entry that fails its schema', async () => {
    const dir = await scratchCopy();
    await writeFile(
      join(dir, 'entries/broken.json'),
      JSON.stringify({ schemaVersion: 1, entryId: 'broken', kind: 'adapter' }),
    );

    const catalog = await loadFrom(dir);
    expect(codes(catalog.issues)).toContain('ENTRY_SCHEMA');
  });

  test('rejects an unknown field through strict parsing', async () => {
    const dir = await scratchCopy();
    const path = join(dir, 'entries/fixture-site.json');
    const entry = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    entry['adapterId'] = 'fixture-reader';
    await writeFile(path, JSON.stringify(entry, null, 2));

    const catalog = await loadFrom(dir);
    expect(codes(catalog.issues)).toContain('ENTRY_SCHEMA');
  });

  test('an empty catalog is valid rather than an error', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'empty-'));
    await writeFile(join(dir, 'ownership.json'), JSON.stringify({ schemaVersion: 1, owners: [] }));
    const catalog = await loadCatalog({
      contentDir: dir,
      tagVocabulary: [],
      protocol,
      buildTime: BUILD_TIME,
    });
    expect(catalog.issues).toEqual([]);
    expect(catalog.entries).toEqual([]);
  });
});
