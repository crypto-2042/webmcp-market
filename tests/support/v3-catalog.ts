import { createHash, generateKeyPairSync, sign as signBytes, type KeyObject } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { UpstreamProtocol } from '../../packages/contracts/src/index.ts';

/**
 * Test support for building a V3 catalog in a temporary directory.
 *
 * Every derived field is produced with the shared protocol functions, so a test catalog
 * is internally consistent exactly like the real loader requires.
 */

export interface SigningKey {
  readonly publicKey: string;
  readonly privateKey: KeyObject;
}

export function makeSigningKey(): SigningKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  return { publicKey: spki.subarray(spki.length - 32).toString('hex'), privateKey };
}

export interface ReleaseSpec {
  readonly version: string;
  readonly manifest: Record<string, unknown>;
  readonly source: string;
  readonly signingKey?: SigningKey | undefined;
  readonly status?: 'published' | 'withdrawn' | undefined;
}

export interface AdapterSpec {
  readonly adapterId: string;
  readonly releases: readonly ReleaseSpec[];
  readonly recommendedVersion?: string | undefined;
}

const PUBLISHER_ID = 'fixture-author';
const SOURCE_COMMIT = '0123456789abcdef0123456789abcdef01234567';

function signManifest(
  protocol: UpstreamProtocol,
  manifest: Record<string, unknown>,
  source: string,
  key: SigningKey,
): Record<string, unknown> {
  const signPayload = protocol.adapterSigningPayload;
  if (signPayload === undefined) throw new Error('adapterSigningPayload is unavailable');
  const payload = signPayload({ manifest, source });
  return {
    ...manifest,
    publisher: {
      publicKey: key.publicKey,
      signature: signBytes(null, Buffer.from(payload), key.privateKey).toString('hex'),
    },
  };
}

export async function writeV3Catalog(
  root: string,
  protocol: UpstreamProtocol,
  adapters: readonly AdapterSpec[],
): Promise<void> {
  await mkdir(join(root, 'publishers'), { recursive: true });
  await writeFile(
    join(root, 'publishers', `${PUBLISHER_ID}.json`),
    JSON.stringify(
      {
        schemaVersion: 1,
        publisherId: PUBLISHER_ID,
        displayName: 'Fixture Author',
        profileUrl: 'https://example.test/author',
        repositoryUrl: 'https://example.test/author/repo',
        supportUrl: 'https://example.test/support',
      },
      null,
      2,
    ),
  );
  await writeFile(
    join(root, 'ownership.json'),
    JSON.stringify({
      schemaVersion: 1,
      owners: adapters.map((adapter) => ({
        adapterId: adapter.adapterId,
        publisherId: PUBLISHER_ID,
        contributorAccounts: ['fixture-author'],
      })),
    }),
  );

  for (const adapter of adapters) {
    await mkdir(join(root, 'entries'), { recursive: true });
    const publishedVersions = adapter.releases
      .filter((release) => (release.status ?? 'published') === 'published')
      .map((release) => release.version)
      .sort();
    const recommended =
      adapter.recommendedVersion ??
      publishedVersions.at(-1) ??
      adapter.releases[0]?.version ??
      '1.0.0';
    await writeFile(
      join(root, 'entries', `${adapter.adapterId}.json`),
      JSON.stringify(
        {
          schemaVersion: 1,
          entryId: adapter.adapterId,
          kind: 'adapter',
          publisherId: PUBLISHER_ID,
          title: `Fixture ${adapter.adapterId}`,
          summary: 'Synthetic V3 adapter used only by tests.',
          category: 'developer-tools',
          tags: [],
          usage: [{ title: 'Open a supported page', body: 'Then discover the tools.' }],
          supportUrl: 'https://example.test/support',
          status: 'active',
          statusReason: null,
          adapterId: adapter.adapterId,
          recommendedVersion: recommended,
        },
        null,
        2,
      ),
    );

    for (const release of adapter.releases) {
      const baseManifest = {
        schemaVersion: 3,
        ...release.manifest,
        id: adapter.adapterId,
        version: release.version,
      };
      const manifest =
        release.signingKey === undefined
          ? baseManifest
          : signManifest(protocol, baseManifest, release.source, release.signingKey);
      const pack = protocol.parseAdapterBundle(
        JSON.stringify({ manifest, source: release.source }),
      );
      const canonical = protocol.serializeAdapterBundle(pack);
      const finalPackage = protocol.parseAdapterBundle(canonical);
      const digests = await protocol.adapterDigests(finalPackage);
      const parsedManifest = protocol.parseAdapterManifest(
        (finalPackage as { manifest: unknown }).manifest,
      );
      const packagePath = protocol.adapterPackagePath?.({
        adapterId: adapter.adapterId,
        version: release.version,
        packageDigest: digests.packageDigest,
      });
      if (packagePath === undefined) throw new Error('adapterPackagePath is unavailable');
      const dir = join(root, 'releases', adapter.adapterId, release.version);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'package.json'), canonical);
      const status = release.status ?? 'published';
      await writeFile(
        join(dir, 'release.json'),
        JSON.stringify(
          {
            schemaVersion: 1,
            adapterId: adapter.adapterId,
            version: release.version,
            publisherId: PUBLISHER_ID,
            sourceRepository: `https://example.test/author/${adapter.adapterId}`,
            sourceCommit: SOURCE_COMMIT,
            license: 'MIT',
            licenseUrl: 'https://example.test/author/LICENSE',
            changelog: 'Synthetic V3 test release.',
            minAgentTabsetVersion: '2.4.0',
            verification: [
              {
                testedAt: '2026-12-15T10:00:00.000Z',
                agentTabsetVersion: '2.4.0',
                chromeVersion: '155.0.8054.0',
                platform: 'macos',
                evidenceUrl: 'https://example.test/evidence/v3',
                notes: 'Synthetic fixture record.',
              },
            ],
            dataUse: { summary: 'No external destinations.', destinations: [] },
            status,
            withdrawalReason: status === 'withdrawn' ? 'Withdrawn for test.' : null,
            review: {
              reviewerId: PUBLISHER_ID,
              reviewedAt: '2026-12-15T11:00:00.000Z',
              evidenceUrl: 'https://example.test/review/v3',
            },
            publishedAt: '2026-12-16T00:00:00.000Z',
            packagePath,
            packageBytes: Buffer.byteLength(canonical, 'utf8'),
            sourceDigest: digests.sourceDigest,
            packageDigest: digests.packageDigest,
            manifest: parsedManifest,
          },
          null,
          2,
        ),
      );
    }
  }
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
