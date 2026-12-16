import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { loadCatalog } from '../../../scripts/catalog-loader.ts';
import {
  loadUpstreamProtocol,
  type UpstreamProtocol,
} from '../../../packages/contracts/src/index.ts';
import {
  makeSigningKey,
  writeV3Catalog,
  type AdapterSpec,
  type ReleaseSpec,
} from '../../support/v3-catalog.ts';

const BUILD_TIME = new Date('2099-01-01T00:00:00.000Z');
const SOURCE = 'toolManager.registerTool({ name: "read_title", execute() { return {}; } });';

let protocol: UpstreamProtocol;
const roots: string[] = [];

beforeAll(async () => {
  protocol = await loadUpstreamProtocol();
});

afterAll(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

function v3Manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 3,
    id: 'placeholder',
    name: 'V3 fixture',
    version: '1.0.0',
    origin: 'https://example.test:8443',
    entry: 'index.js',
    capabilities: {
      domRead: true,
      domWrite: false,
      network: ['https://example.test:8443'],
      openTabs: false,
      storage: false,
    },
    tools: [
      {
        name: 'read_title',
        title: 'Read title',
        description: 'Read the page title.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        outputSchema: { type: 'object' },
        annotations: { readOnlyHint: true },
      },
    ],
    ...overrides,
  };
}

function v2Manifest(version: string): Record<string, unknown> {
  return {
    schemaVersion: 2,
    id: 'placeholder',
    name: 'V2 fixture',
    version,
    origin: 'https://example.test',
    entry: 'index.js',
    tools: [{ name: 'read_title', risk: 'READ' }],
  };
}

async function catalogWith(adapters: readonly AdapterSpec[]) {
  const root = await mkdtemp(join(tmpdir(), 'v3-catalog-'));
  roots.push(root);
  await writeV3Catalog(root, protocol, adapters);
  return {
    root,
    catalog: await loadCatalog({
      contentDir: root,
      tagVocabulary: [],
      protocol,
      buildTime: BUILD_TIME,
    }),
  };
}

const codes = (issues: readonly { code: string; detail?: string }[]) =>
  issues.map((issue) => issue.code);
const details = (issues: readonly { detail?: string }[]) =>
  issues.map((issue) => issue.detail ?? '').join('\n');

function release(
  version: string,
  manifest: Record<string, unknown>,
  signingKey?: ReleaseSpec['signingKey'],
): ReleaseSpec {
  return { version, manifest, source: SOURCE, ...(signingKey === undefined ? {} : { signingKey }) };
}

describe('V3 catalog loading', () => {
  test('accepts a signed V3 release and exposes its manifest', async () => {
    const key = makeSigningKey();
    const { catalog } = await catalogWith([
      {
        adapterId: 'v3-signed',
        releases: [release('1.0.0', v3Manifest(), key)],
      },
    ]);
    expect(catalog.issues).toEqual([]);
    const stored = catalog.releases[0];
    expect(stored?.manifest).toMatchObject({
      schemaVersion: 3,
      id: 'v3-signed',
      version: '1.0.0',
      capabilities: {
        domRead: true,
        domWrite: false,
        network: ['https://example.test:8443'],
        openTabs: false,
        storage: false,
      },
      publisher: { publicKey: key.publicKey },
    });
    expect(stored?.packagePath).toBe(
      `/packages/v3-signed/1.0.0/${stored?.packageDigest ?? ''}.json`,
    );
  });

  test('accepts an unsigned V3 release', async () => {
    const { catalog } = await catalogWith([
      { adapterId: 'v3-unsigned', releases: [release('1.0.0', v3Manifest())] },
    ]);
    expect(catalog.issues).toEqual([]);
    expect(catalog.releases[0]?.manifest).not.toHaveProperty('publisher');
  });

  test('rejects a tampered signature before publication', async () => {
    const key = makeSigningKey();
    const { root, catalog: valid } = await catalogWith([
      { adapterId: 'v3-tampered', releases: [release('1.0.0', v3Manifest(), key)] },
    ]);
    expect(valid.issues).toEqual([]);

    const packagePath = join(root, 'releases', 'v3-tampered', '1.0.0', 'package.json');
    const raw = JSON.parse(await readFile(packagePath, 'utf8')) as {
      manifest: { publisher: { signature: string } };
    };
    const signature = raw.manifest.publisher.signature;
    raw.manifest.publisher.signature = (signature[0] === '0' ? '1' : '0') + signature.slice(1);
    await writeFile(packagePath, JSON.stringify(raw, null, 2));

    const catalog = await loadCatalog({
      contentDir: root,
      tagVocabulary: [],
      protocol,
      buildTime: BUILD_TIME,
    });
    expect(codes(catalog.issues)).toContain('PACKAGE_INVALID');
    expect(details(catalog.issues)).toContain('Invalid publisher signature');
  });

  test('rejects dropping a signature or changing the key between releases', async () => {
    const keyA = makeSigningKey();
    const keyB = makeSigningKey();
    const dropped = await catalogWith([
      {
        adapterId: 'v3-drop',
        releases: [release('2.0.0', v3Manifest(), keyA), release('3.0.0', v3Manifest(), undefined)],
      },
    ]);
    expect(codes(dropped.catalog.issues)).toContain('UPDATE_PUBLISHER_CHANGED');

    const changed = await catalogWith([
      {
        adapterId: 'v3-key-change',
        releases: [release('2.0.0', v3Manifest(), keyA), release('3.0.0', v3Manifest(), keyB)],
      },
    ]);
    expect(codes(changed.catalog.issues)).toContain('UPDATE_PUBLISHER_CHANGED');
  });

  test('rejects downgrading a V3 adapter to an older manifest format', async () => {
    const { catalog } = await catalogWith([
      {
        adapterId: 'v3-downgrade',
        releases: [release('2.0.0', v3Manifest()), release('3.0.0', v2Manifest('3.0.0'))],
      },
    ]);
    expect(codes(catalog.issues)).toContain('UPDATE_FORMAT_DOWNGRADE');
  });
});
