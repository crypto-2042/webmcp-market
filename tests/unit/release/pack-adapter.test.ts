import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import {
  packAdapter,
  type PackAdapterOptions,
  type PackedAdapter,
} from '../../../scripts/pack-adapter.ts';
import {
  loadUpstreamProtocol,
  type UpstreamProtocol,
} from '../../../packages/contracts/src/index.ts';

/**
 * Packaging boundary for the market-local command.
 *
 * These tests use the real pinned contract rather than a stub: the point is that this
 * command produces the same canonical bytes as the upstream packer without needing an
 * AgentTabset checkout. Source is deliberately never evaluated.
 */

const SOURCE = `toolManager.registerTool({
  name: 'read_title',
  execute() {
    return { title: document.title };
  },
});
`;

let protocol: UpstreamProtocol;
let root: string;

beforeAll(async () => {
  protocol = await loadUpstreamProtocol();
  root = await mkdtemp(join(tmpdir(), 'pack-adapter-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  await writeFile(join(root, 'adapter.json'), JSON.stringify(manifest()));
  await writeFile(join(root, 'index.js'), SOURCE);
});

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 3,
    id: 'fixture-pack',
    name: 'Fixture Pack',
    version: '1.0.0',
    origin: 'https://example.test',
    entry: 'index.js',
    capabilities: {
      domRead: true,
      domWrite: false,
      network: [],
      openTabs: false,
      storage: false,
    },
    tools: [
      {
        name: 'read_title',
        description: 'Read the title',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true },
      },
    ],
    ...overrides,
  };
}

function pack(overrides: Partial<PackAdapterOptions> = {}): Promise<PackedAdapter> {
  return packAdapter({
    manifestPath: join(root, 'adapter.json'),
    sourcePath: join(root, 'index.js'),
    outPath: join(root, `out-${randomUUID()}.json`),
    protocol,
    ...overrides,
  });
}

describe('adapter:pack', () => {
  test('writes the canonical bundle and derives its identity', async () => {
    const result = await pack();
    const text = await readFile(result.outPath, 'utf8');
    const expected = protocol.serializeAdapterBundle(
      protocol.parseAdapterBundle(JSON.stringify({ manifest: manifest(), source: SOURCE })),
    );

    expect(text).toBe(expected);
    expect(result.adapterId).toBe('fixture-pack');
    expect(result.version).toBe('1.0.0');
    expect(result.packageBytes).toBe(Buffer.byteLength(expected, 'utf8'));

    const parsed = protocol.parseAdapterBundle(text) as {
      manifest: { id: string; version: string };
      source: string;
    };
    const digests = await protocol.adapterDigests(parsed);
    expect(parsed.manifest.id).toBe('fixture-pack');
    expect(parsed.manifest.version).toBe('1.0.0');
    expect(parsed.source).toBe(SOURCE);
    expect(result.sourceDigest).toBe(digests.sourceDigest);
    expect(result.packageDigest).toBe(digests.packageDigest);
    expect((await stat(result.outPath)).mode & 0o777).toBe(0o600);
  });

  test('refuses to overwrite an existing output file', async () => {
    const outPath = join(root, 'once.json');
    await pack({ outPath });
    await expect(pack({ outPath })).rejects.toThrow(/refusing to overwrite/);
  });

  test('rejects a manifest the shared schema does not accept', async () => {
    await writeFile(join(root, 'adapter.json'), JSON.stringify(manifest({ schemaVersion: 4 })));
    await expect(pack()).rejects.toThrow(/Adapter package is invalid/);
  });

  test('rejects a V3 manifest missing a required capability', async () => {
    await writeFile(
      join(root, 'adapter.json'),
      JSON.stringify(manifest({ capabilities: { domRead: true } })),
    );
    await expect(pack()).rejects.toThrow(/Adapter package is invalid/);
  });

  test('rejects a source over the 256 KiB limit', async () => {
    await writeFile(join(root, 'index.js'), 'x'.repeat(256 * 1024 + 1));
    await expect(pack()).rejects.toThrow(/exceeds the 262144-byte limit/);
  });

  test('rejects a manifest over the 128 KiB limit', async () => {
    await writeFile(join(root, 'adapter.json'), ' '.repeat(128 * 1024 + 1));
    await expect(pack()).rejects.toThrow(/exceeds the 131072-byte limit/);
  });

  test('rejects a source that is not valid UTF-8', async () => {
    await writeFile(join(root, 'index.js'), Uint8Array.from([0xff, 0xfe, 0xfd]));
    await expect(pack()).rejects.toThrow(/must be valid UTF-8/);
  });

  test('never executes the source', async () => {
    await writeFile(
      join(root, 'index.js'),
      "globalThis.__packAdapterExecuted = true; throw new Error('executed');\n",
    );
    await pack();
    expect(
      (globalThis as { __packAdapterExecuted?: boolean }).__packAdapterExecuted,
    ).toBeUndefined();
  });

  test('preserves a UTF-8 BOM in the source', async () => {
    const body = SOURCE;
    await writeFile(
      join(root, 'index.js'),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body, 'utf8')]),
    );

    const result = await pack();
    const parsed = protocol.parseAdapterBundle(await readFile(result.outPath, 'utf8')) as {
      source: string;
    };
    expect(parsed.source).toBe(`\uFEFF${body}`);
  });

  test('optionally signs a V3 package with an Ed25519 private key', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const keyPath = join(root, 'signing-key.pem');
    await writeFile(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const expectedPublicKey = publicKey
      .export({ type: 'spki', format: 'der' })
      .subarray(-32)
      .toString('hex');

    const result = await pack({ signingKeyPath: keyPath });
    const parsed = protocol.parseAdapterBundle(await readFile(result.outPath, 'utf8')) as {
      manifest: { publisher?: { publicKey: string; signature: string } };
    };
    expect(parsed.manifest.publisher?.publicKey).toBe(expectedPublicKey);
    expect(parsed.manifest.publisher?.signature).toMatch(/^[0-9a-f]{128}$/);
    await expect(protocol.adapterDigests(parsed as never)).resolves.toMatchObject({
      packageDigest: result.packageDigest,
    });
  });
});
