import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assetTags,
  entryChunk,
  outputFileFor,
  removeAssetManifest,
  type AssetManifest,
} from '../../../packages/generator/src/index.ts';

const manifest: AssetManifest = {
  'apps/web/src/main.tsx': {
    file: 'assets/main-ABC123.js',
    name: 'main',
    isEntry: true,
    css: ['assets/main-XYZ.css'],
    dynamicImports: ['apps/web/src/islands/CatalogFilters.tsx'],
  },
  'apps/web/src/islands/CatalogFilters.tsx': {
    file: 'assets/CatalogFilters-DEF456.js',
    name: 'CatalogFilters',
    isDynamicEntry: true,
  },
};

describe('entryChunk', () => {
  test('finds the single entry chunk', () => {
    expect(entryChunk(manifest).file).toBe('assets/main-ABC123.js');
  });

  test('fails when there is no entry', () => {
    expect(() => entryChunk({ a: { file: 'a.js' } })).toThrow(/exactly one entry/);
  });

  test('fails when there is more than one entry', () => {
    expect(() =>
      entryChunk({
        a: { file: 'a.js', isEntry: true },
        b: { file: 'b.js', isEntry: true },
      }),
    ).toThrow(/exactly one entry/);
  });
});

describe('assetTags', () => {
  test('reads the real hashed file name from the manifest', () => {
    // The point of reading the manifest is that no hash is ever guessed.
    expect(assetTags(manifest)).toContain('src="/assets/main-ABC123.js"');
  });

  test('emits stylesheets before the script', () => {
    const tags = assetTags(manifest);
    expect(tags.indexOf('<link')).toBeLessThan(tags.indexOf('<script'));
  });

  test('marks the script as a module so it defers without an extra attribute', () => {
    const tags = assetTags(manifest);
    expect(tags).toContain('type="module"');
    expect(tags).not.toContain('defer');
  });
});

describe('outputFileFor', () => {
  test('maps a directory route to its index.html', () => {
    expect(outputFileFor('/')).toBe('index.html');
    expect(outputFileFor('/adapters/x/')).toBe('adapters/x/index.html');
    expect(outputFileFor('/guides/get-started/')).toBe('guides/get-started/index.html');
  });

  test('maps a file route to itself', () => {
    expect(outputFileFor('/404.html')).toBe('404.html');
  });

  test('never escapes the output directory', () => {
    for (const route of ['/', '/adapters/x/', '/404.html']) {
      expect(outputFileFor(route).startsWith('/')).toBe(false);
      expect(outputFileFor(route)).not.toContain('..');
    }
  });
});

describe('removeAssetManifest', () => {
  let outDir: string;

  beforeEach(async () => {
    outDir = await mkdtemp(join(tmpdir(), 'manifest-'));
    await mkdir(join(outDir, '.vite'), { recursive: true });
    await writeFile(join(outDir, '.vite', 'manifest.json'), '{}');
  });

  afterEach(async () => {
    await rm(outDir, { recursive: true, force: true });
  });

  test('removes the manifest from the given output directory', async () => {
    await removeAssetManifest(outDir);
    expect(existsSync(join(outDir, '.vite'))).toBe(false);
  });

  test('does not touch a sibling .vite directory', async () => {
    // Regression: the removal used to be hardcoded to `<repoRoot>/dist`, so any other
    // output directory kept publishing the internal chunk layout.
    const other = await mkdtemp(join(tmpdir(), 'manifest-other-'));
    try {
      await mkdir(join(other, '.vite'), { recursive: true });
      await writeFile(join(other, '.vite', 'manifest.json'), '{}');
      await removeAssetManifest(outDir);
      expect(existsSync(join(other, '.vite', 'manifest.json'))).toBe(true);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });

  test('is idempotent when the directory is already absent', async () => {
    await removeAssetManifest(outDir);
    await expect(removeAssetManifest(outDir)).resolves.toBeUndefined();
  });
});
