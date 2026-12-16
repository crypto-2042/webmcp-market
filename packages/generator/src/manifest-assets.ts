import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The Vite asset manifest.
 *
 * The generator reads the real hashed asset names out of this file rather than assuming
 * a naming scheme. Guessing would break silently the moment Vite changes a hash, splits a
 * chunk differently, or a chunk is dropped for being unused — and it would break by
 * producing a page that references a file that does not exist.
 */

interface ManifestChunk {
  readonly file: string;
  readonly name?: string;
  readonly src?: string;
  readonly isEntry?: boolean;
  readonly isDynamicEntry?: boolean;
  readonly css?: readonly string[];
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
}

export type AssetManifest = Record<string, ManifestChunk>;

export const MANIFEST_PATH = join('.vite', 'manifest.json');

export async function readAssetManifest(assetsDir: string): Promise<AssetManifest> {
  const path = join(assetsDir, MANIFEST_PATH);
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    throw new Error(
      `Missing ${path}. Run \`pnpm build:web\` before \`pnpm generate\`;\n` +
        'the generator reads actual asset names from the manifest instead of guessing them.',
    );
  }
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${path} is not a manifest object`);
  }
  return parsed as AssetManifest;
}

/** The single entry chunk, by `isEntry`. Fails loudly if there is not exactly one. */
export function entryChunk(manifest: AssetManifest): ManifestChunk {
  const entries = Object.values(manifest).filter((chunk) => chunk.isEntry === true);
  if (entries.length !== 1) {
    throw new Error(`Expected exactly one entry chunk in the manifest, found ${entries.length}`);
  }
  const entry = entries[0];
  if (entry === undefined) throw new Error('unreachable');
  return entry;
}

/**
 * Builds the `<link>` and `<script>` tags for a page.
 *
 * Stylesheets come first so the page does not flash unstyled, and the module script is
 * deferred by `type="module"` semantics — no `defer` attribute is needed or wanted.
 */
export function assetTags(manifest: AssetManifest): string {
  const entry = entryChunk(manifest);
  const tags: string[] = [];
  for (const css of entry.css ?? []) {
    tags.push(`<link rel="stylesheet" href="/${css}">`);
  }
  tags.push(`<script type="module" crossorigin src="/${entry.file}"></script>`);
  return tags.join('\n    ');
}

/**
 * Removes the manifest from a published output directory.
 *
 * It is a build input, not a site asset: leaving it in the output would publish the
 * internal chunk layout for no benefit.
 *
 * Takes the output directory rather than the repository root, because the two are not
 * always the same — a fixture build writes elsewhere, and an output-dir-relative guess
 * would silently leave the file published there.
 */
export async function removeAssetManifest(outDir: string): Promise<void> {
  await rm(join(outDir, '.vite'), { recursive: true, force: true });
}
