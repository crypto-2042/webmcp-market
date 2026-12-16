import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import * as v from 'valibot';
import {
  type CatalogEntry,
  type Issue,
  type Ownership,
  OwnershipSchema,
  type Publisher,
  type Release,
  ReleaseSchema,
  PublisherSchema,
  adapterEntrySchema,
  checkCatalog,
  checkOwnership,
  compareVersions,
  domainsFromManifest,
  issue,
  manifestDeclaresSites,
  nativeEntrySchema,
  type ManifestShape,
} from '../packages/catalog/src/index.ts';
import { packagePath, type UpstreamProtocol } from '../packages/contracts/src/index.ts';

/**
 * Reads, parses and validates the on-disk catalog.
 *
 * Splitting read from check keeps every rule testable with in-memory objects: the
 * filesystem layer only turns directories into values and reports shape errors, and
 * `checkCatalog` owns the cross-record rules.
 */

export interface LoadedCatalog {
  readonly entries: readonly CatalogEntry[];
  readonly publishers: readonly Publisher[];
  readonly releases: readonly Release[];
  readonly issues: readonly Issue[];
}

export interface LoadOptions {
  readonly contentDir: string;
  readonly tagVocabulary: readonly string[];
  readonly protocol: UpstreamProtocol;
  readonly buildTime: Date;
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function listJsonFiles(dir: string): Promise<string[]> {
  try {
    const names = await readdir(dir);
    return names.filter((name) => name.endsWith('.json')).sort();
  } catch {
    return [];
  }
}

/** Sorted subdirectory names, or an empty list when the directory does not exist. */
async function listDirectories(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

async function loadPublishers(dir: string, issues: Issue[]): Promise<Publisher[]> {
  const publishers: Publisher[] = [];
  for (const name of await listJsonFiles(dir)) {
    const path = join(dir, name);
    const parsed = v.safeParse(PublisherSchema, await readJson(path));
    if (!parsed.success) {
      issues.push(issue('PUBLISHER_SCHEMA', name, v.summarize(parsed.issues)));
      continue;
    }
    // The filename is the record's identity. A file named after a different publisher
    // would make the directory listing and the content disagree.
    const expected = `${parsed.output.publisherId}.json`;
    if (name !== expected) {
      issues.push(
        issue(
          'PUBLISHER_FILENAME_MISMATCH',
          name,
          `content declares publisherId "${parsed.output.publisherId}", expected file "${expected}"`,
        ),
      );
    }
    publishers.push(parsed.output);
  }
  return publishers;
}

async function loadEntries(
  dir: string,
  tagVocabulary: readonly string[],
  issues: Issue[],
): Promise<CatalogEntry[]> {
  const entries: CatalogEntry[] = [];
  for (const name of await listJsonFiles(dir)) {
    const path = join(dir, name);
    const raw = await readJson(path);

    // `kind` selects the branch, so an unknown value gets a specific error rather than
    // two failed branch attempts.
    const kind = typeof raw === 'object' && raw !== null && 'kind' in raw ? raw.kind : undefined;
    const schema =
      kind === 'adapter'
        ? adapterEntrySchema(tagVocabulary)
        : kind === 'native'
          ? nativeEntrySchema(tagVocabulary)
          : undefined;
    if (schema === undefined) {
      issues.push(
        issue(
          'ENTRY_KIND_UNKNOWN',
          name,
          `kind must be "adapter" or "native", got ${JSON.stringify(kind)}`,
        ),
      );
      continue;
    }

    const parsed = v.safeParse(schema, raw);
    if (!parsed.success) {
      issues.push(issue('ENTRY_SCHEMA', name, v.summarize(parsed.issues)));
      continue;
    }
    const expected = `${parsed.output.entryId}.json`;
    if (name !== expected) {
      issues.push(
        issue(
          'ENTRY_FILENAME_MISMATCH',
          name,
          `content declares entryId "${parsed.output.entryId}", expected file "${expected}"`,
        ),
      );
    }
    entries.push(parsed.output);
  }
  return entries;
}

async function loadOwnership(contentDir: string, issues: Issue[]): Promise<Ownership | undefined> {
  const path = join(contentDir, 'ownership.json');
  if (!existsSync(path)) {
    issues.push(
      issue(
        'OWNERSHIP_MISSING',
        'ownership.json',
        'content/ownership.json is required; publication authority cannot be inferred',
      ),
    );
    return undefined;
  }

  let raw: unknown;
  try {
    raw = await readJson(path);
  } catch (error) {
    issues.push(
      issue(
        'OWNERSHIP_SCHEMA',
        'ownership.json',
        `content/ownership.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    return undefined;
  }

  const parsed = v.safeParse(OwnershipSchema, raw);
  if (!parsed.success) {
    issues.push(issue('OWNERSHIP_SCHEMA', 'ownership.json', v.summarize(parsed.issues)));
    return undefined;
  }
  return parsed.output;
}

/**
 * Loads releases and reconciles each one against its package.
 *
 * The package is parsed with the shared upstream schema and every derived field is
 * recomputed here. A release record therefore cannot claim a digest, byte count or
 * manifest that the submitted package does not actually produce.
 */
async function loadReleases(
  releasesRoot: string,
  protocol: UpstreamProtocol,
  issues: Issue[],
): Promise<Release[]> {
  const releases: Release[] = [];
  // A production catalog may legitimately be empty before the first accepted
  // submission. That must render an empty state, not fail the build.
  const adapterDirs = await listDirectories(releasesRoot);
  for (const adapterId of adapterDirs) {
    const adapterDir = join(releasesRoot, adapterId);
    for (const version of await listDirectories(adapterDir)) {
      const at = `${adapterId}@${version}`;
      const dir = join(adapterDir, version);

      const submissionParsed = v.safeParse(
        ReleaseSchema,
        await readJson(join(dir, 'release.json')),
      );
      if (!submissionParsed.success) {
        issues.push(issue('RELEASE_SCHEMA', at, v.summarize(submissionParsed.issues)));
        continue;
      }
      const record = submissionParsed.output;

      if (record.adapterId !== adapterId || record.version !== version) {
        issues.push(
          issue(
            'RELEASE_PATH_MISMATCH',
            at,
            `record declares ${record.adapterId}@${record.version} but lives at ${adapterId}/${version}`,
          ),
        );
        continue;
      }

      // Parse and digest the package itself. Source is never executed.
      let canonical: string;
      let digests: { sourceDigest: string; packageDigest: string };
      let manifest: ManifestShape;
      try {
        const pack = protocol.parseAdapterBundle(await readFile(join(dir, 'package.json'), 'utf8'));
        canonical = protocol.serializeAdapterBundle(pack);
        // Parse and digest the exact bytes that will be published, including signature
        // verification in the shared `adapterDigests`. A bad signature throws here and
        // becomes PACKAGE_INVALID, blocking the build.
        const finalPackage = protocol.parseAdapterBundle(canonical);
        digests = await protocol.adapterDigests(finalPackage);
        manifest = protocol.parseAdapterManifest(
          (finalPackage as { manifest: unknown }).manifest,
        ) as ManifestShape;
      } catch (error) {
        issues.push(
          issue('PACKAGE_INVALID', at, error instanceof Error ? error.message : String(error)),
        );
        continue;
      }

      if (manifest.id !== adapterId || manifest.version !== version) {
        issues.push(
          issue(
            'PACKAGE_IDENTITY_MISMATCH',
            at,
            `package declares ${manifest.id}@${manifest.version}`,
          ),
        );
        continue;
      }

      // A recorded digest that disagrees with the bytes is the one failure that must
      // never be silently corrected: it means the published record and the package
      // diverged.
      if (record.sourceDigest !== digests.sourceDigest) {
        issues.push(
          issue(
            'SOURCE_DIGEST_MISMATCH',
            at,
            `recorded ${record.sourceDigest}, computed ${digests.sourceDigest}`,
          ),
        );
      }
      if (record.packageDigest !== digests.packageDigest) {
        issues.push(
          issue(
            'PACKAGE_DIGEST_MISMATCH',
            at,
            `recorded ${record.packageDigest}, computed ${digests.packageDigest}`,
          ),
        );
      }

      const bytes = Buffer.byteLength(canonical, 'utf8');
      if (record.packageBytes !== bytes) {
        issues.push(
          issue('PACKAGE_BYTES_MISMATCH', at, `recorded ${record.packageBytes}, computed ${bytes}`),
        );
      }

      // Prefer the shared builder once the linked revision provides it, so the path is
      // produced by the same code the extension validates against.
      const expectedPath =
        protocol.adapterPackagePath?.({
          adapterId,
          version,
          packageDigest: digests.packageDigest,
        }) ?? packagePath({ adapterId, version, packageDigest: digests.packageDigest });
      if (record.packagePath !== expectedPath) {
        issues.push(
          issue(
            'PACKAGE_PATH_MISMATCH',
            at,
            `recorded ${record.packagePath}, expected ${expectedPath}`,
          ),
        );
      }

      const derivedDomains = domainsFromManifest(manifest);
      if (derivedDomains.length === 0 && manifestDeclaresSites(manifest)) {
        issues.push(
          issue(
            'PACKAGE_NO_EFFECTIVE_DOMAIN',
            at,
            'every match pattern is excluded, so the adapter never runs',
          ),
        );
      }

      releases.push({ ...record, manifest });
    }
  }
  return releases;
}

export async function loadCatalog(options: LoadOptions): Promise<LoadedCatalog> {
  const issues: Issue[] = [];
  const { contentDir } = options;

  const publishers = await loadPublishers(join(contentDir, 'publishers'), issues);
  const entries = await loadEntries(join(contentDir, 'entries'), options.tagVocabulary, issues);
  const releases = await loadReleases(join(contentDir, 'releases'), options.protocol, issues);
  const ownership = await loadOwnership(contentDir, issues);

  issues.push(...checkReleaseUpdates(releases, options.protocol));
  issues.push(...checkCatalog({ entries, publishers, releases }, options.buildTime));
  if (ownership !== undefined) {
    issues.push(...checkOwnership(ownership, entries, releases, publishers));
  }

  return { entries, publishers, releases, issues };
}

/**
 * Update gates between releases of the same adapter, in version order.
 *
 * Uses the shared `adapterUpdateBlock` so the catalog cannot accept a V3 downgrade to an
 * older manifest format or a signed package that drops or replaces its public key.
 */
function checkReleaseUpdates(releases: readonly Release[], protocol: UpstreamProtocol): Issue[] {
  const updateBlock = protocol.adapterUpdateBlock;
  const compare = protocol.compareAdapterVersions ?? compareVersions;
  if (updateBlock === undefined) return [];

  const byAdapter = new Map<string, Release[]>();
  for (const release of releases) {
    const list = byAdapter.get(release.adapterId);
    if (list === undefined) byAdapter.set(release.adapterId, [release]);
    else list.push(release);
  }

  const issues: Issue[] = [];
  for (const [adapterId, list] of byAdapter) {
    const sorted = [...list].sort((a, b) => compare(a.version, b.version));
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1];
      const next = sorted[index];
      if (previous === undefined || next === undefined) continue;
      const reason = updateBlock(previous.manifest, next.manifest);
      if (reason === undefined) continue;
      const code =
        reason === 'manifest'
          ? 'UPDATE_FORMAT_DOWNGRADE'
          : reason === 'publisher'
            ? 'UPDATE_PUBLISHER_CHANGED'
            : 'UPDATE_VERSION_NOT_INCREASED';
      issues.push(
        issue(
          code,
          `${adapterId}@${next.version}`,
          `update from ${previous.version} blocked by the shared contract (${reason})`,
        ),
      );
    }
  }
  return issues;
}
