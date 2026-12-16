import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import {
  buildAdapters,
  readLocalAdapterIndex,
  type BuildAdaptersOptions,
} from '../../../scripts/build-adapters.ts';
import {
  loadUpstreamProtocol,
  type UpstreamProtocol,
} from '../../../packages/contracts/src/index.ts';

/**
 * The build-time scan is a convenience, not a publication path. These tests pin the two
 * boundaries that matter: generated packages are reproducible from source, and a source
 * that disagrees with an immutable `content/releases` package fails the build.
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
  root = await mkdtemp(join(tmpdir(), 'build-adapters-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

beforeEach(async () => {
  await rm(join(root, 'adapters'), { recursive: true, force: true });
  await rm(join(root, 'content'), { recursive: true, force: true });
});

function manifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 3,
    id: 'fixture-adapter',
    name: 'Fixture Adapter',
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

async function writeAdapter(
  name: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const dir = join(root, 'adapters', name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'adapter.json'), JSON.stringify(manifest(overrides)));
  await writeFile(join(dir, 'index.js'), SOURCE);
  return dir;
}

function build(overrides: Partial<BuildAdaptersOptions> = {}) {
  return buildAdapters({ repoRoot: root, protocol, ...overrides });
}

describe('build:adapters', () => {
  test('packs adapters and skips templates and directories without a manifest', async () => {
    await writeAdapter('site-one', { id: 'site-one', version: '1.0.0' });
    await writeAdapter('site-two', { id: 'site-two', version: '2.0.0' });
    await writeAdapter('_template', { id: 'template-adapter' });
    await mkdir(join(root, 'adapters', 'jira'), { recursive: true });
    await writeFile(join(root, 'adapters', 'jira', 'manifest.template.json'), '{}');

    const result = await build();

    expect(result.adapters.map((adapter) => `${adapter.adapterId}@${adapter.version}`)).toEqual([
      'site-one@1.0.0',
      'site-two@2.0.0',
    ]);
    expect(result.adapters.every((adapter) => adapter.matchesContentPackage === false)).toBe(true);
    expect(result.skipped).toEqual(['jira']);

    const first = result.adapters[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    const output = await readFile(first.outPath, 'utf8');
    expect(JSON.parse(output)).toMatchObject({
      manifest: { id: 'site-one', version: '1.0.0' },
      source: SOURCE,
    });
    expect(first.outPath).toBe(
      join(root, '.generated', 'adapters', 'site-one', '1.0.0', 'package.json'),
    );

    const index = await readLocalAdapterIndex(join(root, '.generated', 'adapters', 'index.json'));
    expect(index?.adapters.map((adapter) => `${adapter.adapterId}@${adapter.version}`)).toEqual([
      'site-one@1.0.0',
      'site-two@2.0.0',
    ]);
    expect(index?.adapters[0]).toMatchObject({
      sourceDir: 'adapters/site-one',
      packageFile: '.generated/adapters/site-one/1.0.0/package.json',
      origin: 'https://example.test',
    });
  });

  test('fails when two directories declare the same id and version', async () => {
    await writeAdapter('one', { id: 'same-adapter', version: '1.0.0' });
    await writeAdapter('two', { id: 'same-adapter', version: '1.0.0' });

    await expect(build()).rejects.toThrow(/Duplicate adapter same-adapter@1\.0\.0/);
  });

  test('fails when source bytes differ from a content package', async () => {
    await writeAdapter('site-one', { id: 'site-one', version: '1.0.0' });
    const contentPackage = join(root, 'content', 'releases', 'site-one', '1.0.0', 'package.json');
    await mkdir(dirname(contentPackage), { recursive: true });
    await writeFile(contentPackage, '{}\n');

    await expect(build()).rejects.toThrow(/differs from .*package\.json/);
  });

  test('matches a byte-identical content package', async () => {
    await writeAdapter('site-one', { id: 'site-one', version: '1.0.0' });

    const first = await build();
    const generated = first.adapters[0];
    expect(generated).toBeDefined();
    if (generated === undefined) return;

    const contentPackage = join(root, 'content', 'releases', 'site-one', '1.0.0', 'package.json');
    await mkdir(dirname(contentPackage), { recursive: true });
    await copyFile(generated.outPath, contentPackage);

    const second = await build();
    expect(second.adapters[0]?.matchesContentPackage).toBe(true);
  });

  test('fails when two directories reuse one adapter id across versions', async () => {
    await writeAdapter('one', { id: 'same-adapter', version: '1.0.0' });
    await writeAdapter('two', { id: 'same-adapter', version: '2.0.0' });

    await expect(build()).rejects.toThrow(/Duplicate adapter id "same-adapter"/);
  });

  test('returns an empty result when no adapters exist', async () => {
    await expect(build()).resolves.toEqual({ adapters: [], skipped: [] });
    await expect(
      readLocalAdapterIndex(join(root, '.generated', 'adapters', 'index.json')),
    ).resolves.toBeUndefined();
  });

  test('refuses to write outside .generated', async () => {
    await expect(build({ outDir: join(root, 'packages') })).rejects.toThrow(
      /subdirectory of .*\.generated/,
    );
  });
});
