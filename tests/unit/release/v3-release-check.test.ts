import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { runReleaseCheck } from '../../../scripts/release-check-lib.ts';
import {
  loadUpstreamProtocol,
  type UpstreamProtocol,
} from '../../../packages/contracts/src/index.ts';
import { writeV3Catalog } from '../../support/v3-catalog.ts';

const CWD = process.cwd();
const SOURCE = 'toolManager.registerTool({ name: "read_title", execute() { return {}; } });';
let protocol: UpstreamProtocol;
const roots: string[] = [];

beforeAll(async () => {
  protocol = await loadUpstreamProtocol();
});

afterAll(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});

function v3Manifest(): Record<string, unknown> {
  return {
    schemaVersion: 3,
    id: 'placeholder',
    name: 'V3 rollback',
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
        description: 'Read the page title.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true },
      },
    ],
  };
}

describe('release check V3 update gates', () => {
  test('blocks a new release whose version is not higher than the trusted published one', async () => {
    const root = await mkdtemp(join(tmpdir(), 'release-check-v3-'));
    roots.push(root);
    const adapterId = 'v3-rollback';
    const content = join(root, 'content');
    await writeV3Catalog(join(root, 'content'), protocol, [
      {
        adapterId,
        releases: ['1.0.0', '1.5.0', '2.0.0'].map((version) => ({
          version,
          manifest: v3Manifest(),
          source: SOURCE,
        })),
      },
    ]);
    const published = JSON.parse(
      await readFile(join(content, 'releases', adapterId, '2.0.0', 'release.json'), 'utf8'),
    ) as { packageDigest: string; sourceDigest: string };
    const baseline = join(root, 'baseline.json');
    await writeFile(
      baseline,
      JSON.stringify({
        schemaVersion: 1,
        packages: {
          [`${adapterId}@2.0.0`]: {
            packageDigest: published.packageDigest,
            sourceDigest: published.sourceDigest,
          },
        },
        withdrawn: [],
      }),
    );

    const findings = await runReleaseCheck({
      cwd: CWD,
      outDir: join(root, 'dist'),
      contentDir: content,
      generatedDir: join(CWD, '.generated'),
      baselinePath: baseline,
      siteConfigPath: join(CWD, 'config', 'site.json'),
      fixtureIds: [],
    });
    const codes = findings.map((finding) => finding.code);
    expect(codes).toContain('UPDATE_VERSION_NOT_INCREASED');
  });
});
