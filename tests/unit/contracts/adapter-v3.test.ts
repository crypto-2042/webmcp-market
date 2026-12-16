import { generateKeyPairSync, sign as signBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { packAdapter } from '../../../scripts/pack-adapter.ts';
import {
  hasAdapterManifestV2,
  hasAdapterManifestV3,
  loadUpstreamProtocol,
  type AdapterManifestParser,
  type UpstreamProtocol,
} from '../../../packages/contracts/src/index.ts';

/**
 * V3 shared-contract behaviour from the pinned snapshot.
 *
 * Every assertion goes through the reviewed upstream functions: the market must not
 * maintain a second manifest schema, route matcher, risk rule or digest implementation.
 */

let protocol: UpstreamProtocol;

beforeAll(async () => {
  protocol = await loadUpstreamProtocol();
});

const BASE_MANIFEST = {
  schemaVersion: 3,
  id: 'heading-reader',
  name: 'Heading reader',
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
      name: 'read_heading',
      title: 'Read heading',
      description: 'Read the first heading.',
      pathMatches: '/items/:id',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', required: ['heading'] },
      annotations: { readOnlyHint: true },
    },
  ],
};

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...BASE_MANIFEST, ...overrides };
}

function parsedManifest(value: unknown): Record<string, unknown> {
  return protocol.parseAdapterManifest(value) as Record<string, unknown>;
}

function makeKeyPair(): {
  publicKey: string;
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'];
} {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return { publicKey: spki.subarray(spki.length - 32).toString('hex'), privateKey };
}

function signedManifest(
  base: Record<string, unknown>,
  publicKey: string,
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'],
): Record<string, unknown> {
  const payload = protocol.adapterSigningPayload?.({
    manifest: base,
    source: 'toolManager.registerTool({});',
  });
  if (payload === undefined) throw new Error('adapterSigningPayload is missing');
  return {
    ...base,
    publisher: {
      publicKey,
      signature: signBytes(null, Buffer.from(payload), privateKey).toString('hex'),
    },
  };
}

const SOURCE = 'toolManager.registerTool({});';

describe('V3 manifest parsing', () => {
  test('accepts a complete V3 manifest and normalizes effective risk', () => {
    const parsed = parsedManifest(
      manifest({
        tools: [
          {
            name: 'read_default',
            description: 'read',
            inputSchema: { type: 'object' },
            annotations: { readOnlyHint: true },
          },
          {
            name: 'legacy_read_risk_only',
            description: 'read',
            inputSchema: { type: 'object' },
            risk: 'READ',
          },
          {
            name: 'consequential',
            description: 'c',
            inputSchema: { type: 'object' },
            annotations: { consequentialHint: true },
          },
          {
            name: 'explicit_write',
            description: 'w',
            inputSchema: { type: 'object' },
            risk: 'WRITE',
            annotations: { readOnlyHint: true },
          },
          {
            name: 'explicit_consequential',
            description: 'c',
            inputSchema: { type: 'object' },
            risk: 'CONSEQUENTIAL',
          },
        ],
      }),
    ) as { tools: readonly { name: string; risk: string }[] };
    expect(parsed.tools.map((tool) => [tool.name, tool.risk])).toEqual([
      ['read_default', 'READ'],
      ['legacy_read_risk_only', 'WRITE'],
      ['consequential', 'CONSEQUENTIAL'],
      ['explicit_write', 'WRITE'],
      ['explicit_consequential', 'CONSEQUENTIAL'],
    ]);
  });

  test('rejects missing required fields and duplicate tool names', () => {
    const missingDescription = manifest({
      tools: [
        {
          name: 'read_default',
          inputSchema: { type: 'object' },
          annotations: { readOnlyHint: true },
        },
      ],
    });
    expect(() => parsedManifest(missingDescription)).toThrow();

    const missingCapability = manifest();
    delete missingCapability.capabilities;
    expect(() => parsedManifest(missingCapability)).toThrow();

    expect(() =>
      parsedManifest(
        manifest({
          tools: [
            { name: 'same', description: 'a', inputSchema: { type: 'object' } },
            { name: 'same', description: 'b', inputSchema: { type: 'object' } },
          ],
        }),
      ),
    ).toThrow();
  });

  test('rejects malformed V3 path templates', () => {
    for (const pathMatches of ['/a/:', '/a//b?', '/a/:1bad', '/a/../b', '/a/#/b/#/c', '^/a$']) {
      expect(() =>
        parsedManifest(
          manifest({
            tools: [
              {
                name: 'tool',
                description: 'd',
                inputSchema: { type: 'object' },
                pathMatches,
              },
            ],
          }),
        ),
      ).toThrow();
    }
  });
});

describe('V3 route matching', () => {
  test('matches /microsoft/vscode with four tools and not the issues subroute', async () => {
    const raw: unknown = JSON.parse(
      await readFile('tests/fixtures/adapter-v3/github/adapter.json', 'utf8'),
    );
    const parsed = protocol.parseAdapterManifest(raw);
    const applicable = protocol.applicableAdapterTools;
    expect(applicable).toBeDefined();
    if (applicable === undefined) return;
    const names = (url: string) =>
      (applicable(parsed, new URL(url)) as readonly { name: string }[]).map((tool) => tool.name);
    expect(names('https://github.com/microsoft/vscode')).toEqual([
      'read_repository',
      'repository_api',
      'show_branches',
      'open_issues_tab',
    ]);
    expect(names('https://github.com/microsoft/vscode/issues')).toEqual([]);
    // A segment parameter matches one whole segment; query strings do not participate.
    expect(names('https://github.com/Microsoft/VSCode')).toHaveLength(4);
    expect(names('https://github.com/microsoft/vscode?tab=1')).toHaveLength(4);
    // Literal segments are case-sensitive.
    const literal = protocol.parseAdapterManifest(
      manifest({
        tools: [
          {
            name: 'literal',
            description: 'literal',
            inputSchema: { type: 'object' },
            pathMatches: '/Issues/:id',
            annotations: { readOnlyHint: true },
          },
        ],
      }),
    );
    expect(applicable(literal, new URL('https://example.test/Issues/1'))).toHaveLength(1);
    expect(applicable(literal, new URL('https://example.test/issues/1'))).toHaveLength(0);
  });

  test('enforces exact origin ports and rejects encoded path separators', () => {
    const parsed = protocol.parseAdapterManifest(
      manifest({
        origin: 'https://example.test:8443',
        tools: [
          {
            name: 'item',
            description: 'item',
            inputSchema: { type: 'object' },
            pathMatches: '/items/:id',
            annotations: { readOnlyHint: true },
          },
        ],
      }),
    );
    const applicable = protocol.applicableAdapterTools;
    if (applicable === undefined) throw new Error('applicableAdapterTools is missing');
    expect(applicable(parsed, new URL('https://example.test:8443/items/1'))).toHaveLength(1);
    expect(applicable(parsed, new URL('https://example.test/items/1'))).toHaveLength(0);
    expect(applicable(parsed, new URL('https://example.test:8443/items/a%2Fb'))).toHaveLength(0);
    expect(applicable(parsed, new URL('https://example.test:8443/items/a%5Cb'))).toHaveLength(0);
  });

  test('matches hash-route templates while ignoring the hash query suffix', () => {
    const parsed = protocol.parseAdapterManifest(
      manifest({
        tools: [
          {
            name: 'hash_route',
            description: 'hash',
            inputSchema: { type: 'object' },
            pathMatches: '/app/#/browse/:issueKey',
            annotations: { readOnlyHint: true },
          },
        ],
      }),
    );
    const applicable = protocol.applicableAdapterTools;
    if (applicable === undefined) throw new Error('applicableAdapterTools is missing');
    expect(
      applicable(parsed, new URL('https://example.test/app/#/browse/ABC-1?tab=2')),
    ).toHaveLength(1);
    expect(applicable(parsed, new URL('https://example.test/app/#/browse/ABC-1'))).toHaveLength(1);
    expect(applicable(parsed, new URL('https://example.test/app/#/view/ABC-2'))).toHaveLength(0);
    // A template without `#` matches pathname only, even when the URL has a hash.
    const plain = protocol.parseAdapterManifest(
      manifest({
        tools: [
          {
            name: 'plain',
            description: 'plain',
            inputSchema: { type: 'object' },
            pathMatches: '/items/:id',
            annotations: { readOnlyHint: true },
          },
        ],
      }),
    );
    expect(applicable(plain, new URL('https://example.test/items/1#other'))).toHaveLength(1);
  });
});

describe('V3 digests, signatures and update gates', () => {
  test('packs the upstream GitHub fixture to the pinned bytes and digests', async () => {
    const root = await mkdtemp(join(tmpdir(), 'v3-pack-'));
    try {
      const outPath = join(root, 'github-repository.json');
      const packed = await packAdapter({
        manifestPath: 'tests/fixtures/adapter-v3/github/adapter.json',
        sourcePath: 'tests/fixtures/adapter-v3/github/index.js',
        outPath,
        protocol,
      });
      expect(packed.adapterId).toBe('github-repository');
      expect(packed.version).toBe('2.0.0');
      expect(packed.packageBytes).toBe(4164);
      expect(packed.sourceDigest).toBe(
        '418208b9aa79c712d00d4567dbbb5ca77faba62270562803aea1361042cfdb32',
      );
      expect(packed.packageDigest).toBe(
        '0397547b6492e05f7edabd1e0d9f6cee67a4d49b0fd4255f56d1a2aa56d9fc33',
      );
      expect(
        protocol.adapterPackagePath?.({
          adapterId: packed.adapterId,
          version: packed.version,
          packageDigest: packed.packageDigest,
        }),
      ).toBe(
        '/packages/github-repository/2.0.0/0397547b6492e05f7edabd1e0d9f6cee67a4d49b0fd4255f56d1a2aa56d9fc33.json',
      );
      const reparsed = protocol.parseAdapterBundle(await readFile(outPath, 'utf8'));
      expect(reparsed).toMatchObject({
        manifest: { schemaVersion: 3, id: 'github-repository', version: '2.0.0' },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('reordering manifest keys does not change the canonical package digest', async () => {
    const reordered = {
      tools: BASE_MANIFEST.tools,
      entry: BASE_MANIFEST.entry,
      capabilities: {
        storage: false,
        openTabs: false,
        network: [],
        domWrite: false,
        domRead: true,
      },
      origin: BASE_MANIFEST.origin,
      version: BASE_MANIFEST.version,
      name: BASE_MANIFEST.name,
      id: BASE_MANIFEST.id,
      schemaVersion: 3,
    };
    const first = await protocol.adapterDigests(
      protocol.parseAdapterBundle(JSON.stringify({ manifest: BASE_MANIFEST, source: SOURCE })),
    );
    const second = await protocol.adapterDigests(
      protocol.parseAdapterBundle(JSON.stringify({ manifest: reordered, source: SOURCE })),
    );
    expect(second.packageDigest).toBe(first.packageDigest);
    expect(second.sourceDigest).toBe(first.sourceDigest);
  });

  test('signs and verifies a V3 package, and rejects a tampered signature', async () => {
    const { publicKey, privateKey } = makeKeyPair();
    const signed = signedManifest(BASE_MANIFEST, publicKey, privateKey);
    const pack = { manifest: signed, source: SOURCE };
    const parsed = protocol.parseAdapterBundle(JSON.stringify(pack));
    const digests = await protocol.adapterDigests(parsed);
    expect(digests.sourceDigest).toMatch(/^[0-9a-f]{64}$/);

    const payload = protocol.adapterSigningPayload?.(parsed);
    expect(payload).toBeDefined();
    expect(Buffer.from(payload ?? new Uint8Array()).toString('utf8')).toContain('AgentTabset/v3');

    const tampered = {
      ...signed,
      publisher: {
        publicKey,
        signature: (signed.publisher as { signature: string }).signature.replace(
          /^./,
          (character) => (character === '0' ? '1' : '0'),
        ),
      },
    };
    const tamperedPackage = protocol.parseAdapterBundle(
      JSON.stringify({ manifest: tampered, source: SOURCE }),
    );
    await expect(protocol.adapterDigests(tamperedPackage as never)).rejects.toThrow(
      /Invalid publisher signature/,
    );
  });

  test('adapterUpdateBlock blocks downgrade, signature/key changes and rollback', () => {
    const a = makeKeyPair();
    const b = makeKeyPair();
    const previous = signedManifest(BASE_MANIFEST, a.publicKey, a.privateKey);
    const updateBlock = protocol.adapterUpdateBlock;
    expect(updateBlock).toBeDefined();
    if (updateBlock === undefined) return;

    const sameKeyNext = signedManifest(
      { ...BASE_MANIFEST, version: '1.1.0' },
      a.publicKey,
      a.privateKey,
    );
    expect(updateBlock(previous, sameKeyNext)).toBeUndefined();
    expect(
      updateBlock(
        previous,
        signedManifest({ ...BASE_MANIFEST, version: '1.1.0' }, b.publicKey, b.privateKey),
      ),
    ).toBe('publisher');
    expect(updateBlock(previous, { ...BASE_MANIFEST, version: '1.1.0' })).toBe('publisher');
    expect(
      updateBlock(previous, {
        ...BASE_MANIFEST,
        schemaVersion: 2,
        version: '2.0.0',
        tools: [{ name: 'probe', risk: 'READ' }],
      }),
    ).toBe('manifest');
    expect(updateBlock(previous, signedManifest(BASE_MANIFEST, a.publicKey, a.privateKey))).toBe(
      'version',
    );
    expect(
      updateBlock(
        previous,
        signedManifest({ ...BASE_MANIFEST, version: '0.9.0' }, a.publicKey, a.privateKey),
      ),
    ).toBe('version');
    expect(updateBlock(undefined, previous)).toBeUndefined();
  });

  test('blanket V2 checks cannot stand in for a V3 probe', () => {
    // An old snapshot accepts V2 and rejects V3. The capability probe must ask the parser.
    const legacyParser: AdapterManifestParser = {
      parseAdapterManifest: (input: unknown) => {
        const version =
          typeof input === 'object' && input !== null && 'schemaVersion' in input
            ? (input as { schemaVersion?: unknown }).schemaVersion
            : undefined;
        if (version === 3) throw new Error('V3 is not supported');
        return input;
      },
    };
    expect(hasAdapterManifestV2(legacyParser)).toBe(true);
    expect(hasAdapterManifestV3(legacyParser)).toBe(false);
    expect(hasAdapterManifestV3(protocol)).toBe(true);
  });
});
