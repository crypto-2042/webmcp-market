import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { loadCatalog } from './catalog-loader.ts';
import {
  mergeReleaseBaseline,
  readReleaseBaseline,
  writeReleaseBaseline,
} from './release-baseline.ts';
import {
  AGENT_TABSET_LOCK_PATH,
  loadUpstreamProtocol,
  parseAgentTabsetLock,
} from '../packages/contracts/src/index.ts';

/**
 * The release manifest and the immutable baseline.
 *
 * Two artifacts come out of a release:
 *
 * - `dist/manifest.json` — every deployed file with its hash and size, so a deploy can be
 *   verified after the fact and two builds of the same content can be compared.
 * - `config/release-baseline.json` — what has been published. This is what makes
 *   immutability enforceable: the next release compares against it and refuses to change
 *   a version that already shipped.
 *
 * The baseline is written by the release job, not by `build`, so a developer cannot
 * advance it by running a local command.
 */

interface FileEntry {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface ReleaseManifest {
  readonly schemaVersion: 1;
  readonly packageRevision: string;
  readonly handoffRevision: string | null;
  readonly files: readonly FileEntry[];
  readonly packages: readonly {
    readonly adapterId: string;
    readonly version: string;
    readonly packageDigest: string;
    readonly sourceDigest: string;
    readonly path: string;
  }[];
  readonly withdrawn: readonly string[];
}

async function walk(dir: string, base = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full, base)));
    else files.push(relative(base, full));
  }
  return files.sort();
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

const cwd = process.cwd();
const outDir = resolve(
  process.argv.includes('--out-dir')
    ? (process.argv[process.argv.indexOf('--out-dir') + 1] ?? 'dist')
    : 'dist',
);

const lock = parseAgentTabsetLock(
  JSON.parse(await readFile(join(cwd, AGENT_TABSET_LOCK_PATH), 'utf8')),
);
const protocol = await loadUpstreamProtocol(join(cwd, '.generated'));
const tagsRaw: unknown = JSON.parse(await readFile(join(cwd, 'config', 'tags.json'), 'utf8'));
const vocabulary =
  typeof tagsRaw === 'object' &&
  tagsRaw !== null &&
  'tags' in tagsRaw &&
  Array.isArray(tagsRaw.tags)
    ? tagsRaw.tags.filter((tag): tag is string => typeof tag === 'string')
    : [];

const catalog = await loadCatalog({
  contentDir: resolve(
    process.argv.includes('--content-dir')
      ? (process.argv[process.argv.indexOf('--content-dir') + 1] ?? 'content')
      : 'content',
  ),
  tagVocabulary: vocabulary,
  protocol,
  buildTime: new Date(),
});

if (catalog.issues.length > 0) {
  throw new Error('Refusing to write a manifest for an invalid catalog');
}

// Every deployed file, hashed. The manifest itself is written afterwards so it is not
// listed among its own entries.
const files: FileEntry[] = [];
for (const path of await walk(outDir)) {
  if (path === 'manifest.json') continue;
  const buffer = await readFile(join(outDir, path));
  files.push({ path: `/${path}`, bytes: buffer.byteLength, sha256: sha256(buffer) });
}

const packages = catalog.releases
  .filter((release) => release.status === 'published')
  .map((release) => ({
    adapterId: release.adapterId,
    version: release.version,
    packageDigest: release.packageDigest,
    sourceDigest: release.sourceDigest,
    path: release.packagePath,
  }));

const withdrawn = catalog.releases
  .filter((release) => release.status === 'withdrawn')
  .map((release) => `${release.adapterId}@${release.version}`);

const manifest: ReleaseManifest = {
  schemaVersion: 1,
  packageRevision: lock.packageRevision,
  handoffRevision: lock.handoffRevision,
  files,
  packages,
  withdrawn,
};

await writeFile(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

// The baseline is tracked in source control and committed back by the release job. It
// accumulates rather than resetting: a version withdrawn earlier must stay recorded as
// withdrawn, and a package published earlier must keep its original digest.
const baselinePath = join(cwd, 'config', 'release-baseline.json');
const previous = await readReleaseBaseline(baselinePath);
const baseline = mergeReleaseBaseline(previous, packages, withdrawn);
await writeReleaseBaseline(baselinePath, baseline);

process.stdout.write(
  `Wrote manifest.json (${files.length} files) and updated config/release-baseline.json ` +
    `(${Object.keys(baseline.packages).length} published, ${baseline.withdrawn.length} withdrawn).\n`,
);
