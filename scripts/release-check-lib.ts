import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import * as v from 'valibot';
import {
  MAX_INDEX_BYTES,
  SiteConfigSchema,
  parseCatalogIndex,
  type Publisher,
  type Release,
} from '@webmcp-market/catalog';
import {
  CONTENT_SECURITY_POLICY,
  LOCAL_PREVIEW_MARKER,
  REQUIRED_HEADER_ASSERTIONS,
  outputFileFor,
} from '@webmcp-market/generator';
import { loadCatalog } from './catalog-loader.ts';
import {
  ReleaseBaselineError,
  readReleaseBaseline,
  type ReleaseBaseline,
} from './release-baseline.ts';
import {
  AGENT_TABSET_LOCK_PATH,
  hasAdapterManifestV3,
  loadUpstreamProtocol,
  missingV3Exports,
  parseAgentTabsetLock,
  type UpstreamProtocol,
} from '../packages/contracts/src/index.ts';

/**
 * Pre-publication checks.
 *
 * Runs against a *built* `dist/`, not against the sources, so it observes what would
 * actually be served. Every check here is a reason not to publish; the command exits
 * non-zero on the first category of failure and reports all of them.
 *
 * This is deliberately separate from `build`. A local development build uses placeholder
 * values and must keep working; only a release build has to satisfy these rules.
 */

interface Finding {
  readonly code: string;
  readonly detail: string;
}

interface Context {
  readonly cwd: string;
  readonly outDir: string;
  readonly contentDir: string;
  readonly baselinePath: string;
  readonly findings: Finding[];
}

function fail(context: Context, code: string, detail: string): void {
  context.findings.push({ code, detail });
}

async function readJsonIfPresent(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Build provenance
// ---------------------------------------------------------------------------

/**
 * The local-only escape hatch must not be set.
 *
 * `AGENT_TABSET_ALLOW_DIRTY=1` lets `contracts:prepare` accept a checkout with modified
 * `packages/`, which is how a developer explores unreleased schema. A release built that
 * way is not reproducible from the lock, so allowing it here would turn a development
 * convenience into a silent hole in the pinning guarantee.
 */
function checkDirtyOverride(context: Context): void {
  const value = process.env['AGENT_TABSET_ALLOW_DIRTY'];
  if (value !== undefined && value !== '' && value !== '0') {
    fail(
      context,
      'ALLOW_DIRTY_SET',
      `AGENT_TABSET_ALLOW_DIRTY=${value} is set. A release must be built from a clean ` +
        'checkout at the pinned revision, or it is not reproducible from the lock.',
    );
  }
}

/** The pinned revision must export the handoff contract, not a stub. */
async function checkRealHandoffContract(context: Context): Promise<void> {
  const lockRaw = await readJsonIfPresent(join(context.cwd, AGENT_TABSET_LOCK_PATH));
  const lock = parseAgentTabsetLock(lockRaw);
  if (lock.handoffRevision === null) {
    fail(
      context,
      'HANDOFF_STUB',
      'lock.handoffRevision is null, so the built contract is a placeholder. ' +
        'Publishing a download-only artifact as a release is allowed only when the site ' +
        'is also configured download-only; see HANDFOFF_MODE_WITH_STUB.',
    );
  }
}

/**
 * The pinned revision must be able to validate and publish V3 packages.
 *
 * A missing export would otherwise surface later as a confusing parse failure or, worse,
 * as an artifact built by a different (hand-written) rule set.
 */
function checkV3Contract(context: Context, protocol: UpstreamProtocol): void {
  const missing = missingV3Exports(protocol);
  if (missing.length > 0) {
    fail(
      context,
      'V3_EXPORTS_MISSING',
      `the pinned contract does not export: ${missing.join(', ')}`,
    );
  }
  if (!hasAdapterManifestV3(protocol)) {
    fail(
      context,
      'V3_MANIFEST_UNSUPPORTED',
      'the pinned shared parser rejects a minimal valid V3 manifest',
    );
  }
}

// ---------------------------------------------------------------------------
// Site configuration
// ---------------------------------------------------------------------------

/** Production values, not placeholders. */
function checkSiteConfig(context: Context, config: v.InferOutput<typeof SiteConfigSchema>): void {
  if (config.logRetentionDays === null) {
    fail(
      context,
      'LOG_RETENTION_UNSET',
      "logRetentionDays is null. The privacy page must state the host's actual retention; " +
        '"no logs at all" cannot be claimed.',
    );
  }

  // A placeholder contact is worse than an obviously missing one: it looks answered.
  if (/example\.(com|test|org)|placeholder|changeme|todo/i.test(config.securityContact)) {
    fail(
      context,
      'SECURITY_CONTACT_PLACEHOLDER',
      `securityContact looks like a placeholder: ${config.securityContact}`,
    );
  }

  for (const [label, value] of [
    ['supportUrl', config.supportUrl],
    ['siteOrigin', config.siteOrigin],
  ] as const) {
    if (value !== null && /example\.(com|test|org)|localhost|\.local|127\.0\.0\.1/i.test(value)) {
      fail(context, 'PLACEHOLDER_URL', `${label} points at a placeholder host: ${value}`);
    }
  }

  if (config.mode === 'handoff') {
    if (config.siteOrigin === null) {
      fail(context, 'HANDOFF_WITHOUT_ORIGIN', 'handoff mode requires siteOrigin');
    }
    if (/example\.(com|test|org)|localhost|\.local/i.test(config.extensionInstallUrl)) {
      fail(
        context,
        'PLACEHOLDER_URL',
        `extensionInstallUrl points at a placeholder host: ${config.extensionInstallUrl}`,
      );
    }
  }

  // The converse of the lock check: a stub with handoff mode would present a placeholder
  // as working integration.
  if (config.mode === 'handoff' && context.findings.some((item) => item.code === 'HANDOFF_STUB')) {
    fail(
      context,
      'HANDOFF_MODE_WITH_STUB',
      'site is configured for handoff but the pinned contract is a stub. ' +
        'Either pin a revision that exports the response schema, or run download-only.',
    );
  }
}

// ---------------------------------------------------------------------------
// Fixture leakage
// ---------------------------------------------------------------------------

/**
 * Fixture identifiers must not appear in a release.
 *
 * Checked against the built index rather than the sources, because the realistic mistake
 * is a build pointed at `tests/fixtures/` rather than a stray file in `content/`.
 */
async function checkNoFixtureLeakage(
  context: Context,
  fixtureIds: readonly string[],
): Promise<void> {
  const indexRaw = await readJsonIfPresent(join(context.outDir, 'catalog', 'v1', 'index.json'));
  if (indexRaw === undefined) return;
  const index = parseCatalogIndex(indexRaw);
  const leaked = index.entries
    .map((entry) => entry.entryId)
    .filter((entryId) => fixtureIds.includes(entryId));
  if (leaked.length > 0) {
    fail(
      context,
      'FIXTURE_LEAKED',
      `the published catalog contains fixture entries: ${leaked.join(', ')}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Index
// ---------------------------------------------------------------------------

async function checkSearchIndex(context: Context): Promise<void> {
  const path = join(context.outDir, 'catalog', 'v1', 'index.json');
  const raw = await readJsonIfPresent(path);
  if (raw === undefined) {
    fail(context, 'INDEX_MISSING', '/catalog/v1/index.json was not generated');
    return;
  }
  const bytes = Buffer.byteLength(JSON.stringify(raw), 'utf8');
  if (bytes > MAX_INDEX_BYTES) {
    fail(context, 'INDEX_TOO_LARGE', `index is ${bytes} bytes, over the ${MAX_INDEX_BYTES} cap`);
  }
  parseCatalogIndex(raw);
}

// ---------------------------------------------------------------------------
// Headers
// ---------------------------------------------------------------------------

/**
 * The header file must exist and carry every required rule.
 *
 * Read as text rather than trusting the generator: the point is to check what would be
 * deployed, and a platform that ignores the file is a platform that cannot enforce the
 * package `no-store` rule.
 */
async function checkHeaders(context: Context): Promise<void> {
  const path = join(context.outDir, '_headers');
  if (!existsSync(path)) {
    fail(
      context,
      'HEADERS_MISSING',
      'dist/_headers is missing. Without it the package no-store rule and the CSP cannot ' +
        'be enforced. GitHub Pages cannot set headers and is not a compliant host.',
    );
    return;
  }
  const text = await readFile(path, 'utf8');

  for (const assertion of REQUIRED_HEADER_ASSERTIONS) {
    if (!text.includes(assertion.expected)) {
      fail(
        context,
        'HEADER_RULE_MISSING',
        `missing "${assertion.expected}" (${assertion.description})`,
      );
    }
  }
  if (!text.includes(CONTENT_SECURITY_POLICY)) {
    fail(context, 'CSP_MISSING', 'the generated header file does not carry the expected CSP');
  }
  // These would each weaken the policy the site is designed around.
  for (const forbidden of ["'unsafe-inline'", "'unsafe-eval'", 'unsafe-eval']) {
    if (text.includes(forbidden)) {
      fail(context, 'CSP_WEAKENED', `the CSP contains ${forbidden}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Package bytes
// ---------------------------------------------------------------------------

/**
 * Every published package must exist, be JSON, and match its own path digest.
 *
 * Digest and bytes are recomputed here rather than read from `release.json`: a release
 * record that agreed with itself while disagreeing with the file would be exactly the
 * failure this check exists to catch.
 */
async function checkPackages(
  context: Context,
  releases: readonly Release[],
  protocol: UpstreamProtocol,
): Promise<void> {
  for (const release of releases) {
    const at = `${release.adapterId}@${release.version}`;
    const path = join(context.outDir, release.packagePath);

    if (release.status === 'withdrawn') {
      // A withdrawn release must have no downloadable bytes at all. Not a 410 page, not a
      // stub — nothing. Static hosting answers 404, which is the documented fallback.
      if (existsSync(path)) {
        fail(
          context,
          'WITHDRAWN_PACKAGE_PRESENT',
          `${at} is withdrawn but ${release.packagePath} exists on disk`,
        );
      }
      continue;
    }

    if (!existsSync(path)) {
      fail(
        context,
        'PACKAGE_MISSING',
        `${at} is published but ${release.packagePath} was not written`,
      );
      continue;
    }

    const bytes = await readFile(path);
    if (bytes.byteLength !== release.packageBytes) {
      fail(context, 'PACKAGE_BYTES_MISMATCH', `${at}: file size differs from release.json`);
    }
    let digests: { sourceDigest: string; packageDigest: string };
    try {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      const pack = protocol.parseAdapterBundle(text);
      if (text !== protocol.serializeAdapterBundle(pack)) {
        fail(context, 'PACKAGE_NOT_CANONICAL', `${at}: file differs from the shared serialization`);
      }
      const { manifest } = pack as { manifest: { id: string; version: string } };
      if (manifest.id !== release.adapterId || manifest.version !== release.version) {
        fail(
          context,
          'PACKAGE_IDENTITY_MISMATCH',
          `${at}: file declares a different ID or version`,
        );
      }
      digests = await protocol.adapterDigests(pack);
    } catch (error) {
      fail(
        context,
        'PACKAGE_UNPARSEABLE',
        `${at}: ${error instanceof Error ? error.message : String(error)}`,
      );
      continue;
    }

    const pathDigest = release.packagePath
      .split('/')
      .at(-1)
      ?.replace(/\.json$/, '');
    if (digests.packageDigest !== pathDigest) {
      fail(
        context,
        'PACKAGE_DIGEST_MISMATCH',
        `${at}: path names ${String(pathDigest)} but the bytes digest to ${digests.packageDigest}`,
      );
    }
    if (
      digests.packageDigest !== release.packageDigest ||
      digests.sourceDigest !== release.sourceDigest
    ) {
      fail(context, 'PACKAGE_RECORD_MISMATCH', `${at}: release.json records a different digest`);
    }
    if (pathDigest !== undefined && /[A-Z]/.test(pathDigest)) {
      fail(
        context,
        'PACKAGE_DIGEST_NOT_LOWERCASE',
        `${at}: the digest in the path is not lowercase`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Immutability baseline
// ---------------------------------------------------------------------------

/**
 * Reads the tracked baseline.
 *
 * Missing and malformed files are blocking findings. Treating either as "the first
 * release" would silently disable the only check that keeps a published digest
 * immutable.
 */
async function checkBaseline(context: Context): Promise<ReleaseBaseline | undefined> {
  try {
    return await readReleaseBaseline(context.baselinePath);
  } catch (error) {
    if (error instanceof ReleaseBaselineError) {
      fail(context, error.code, error.message);
      return undefined;
    }
    fail(
      context,
      'BASELINE_INVALID',
      `Release baseline could not be checked: ${error instanceof Error ? error.message : String(error)}`,
    );
    return undefined;
  }
}

/**
 * A published `adapterId@version` can never change its bytes.
 *
 * Without this, a contributor could fix a defect by editing a released version in place,
 * and the digest a user reviewed would no longer describe what they receive. A fix must be
 * a new version.
 */
function checkImmutability(
  context: Context,
  baseline: ReleaseBaseline,
  releases: readonly Release[],
): void {
  for (const release of releases) {
    const at = `${release.adapterId}@${release.version}`;
    const previous = baseline.packages[at];
    if (previous === undefined) continue;

    if (previous.packageDigest !== release.packageDigest) {
      fail(
        context,
        'IMMUTABLE_PACKAGE_CHANGED',
        `${at}: already published as ${previous.packageDigest}, now ${release.packageDigest}. ` +
          'A released version can never change; publish a new version instead.',
      );
    }
    // A withdrawn version must not be brought back by republishing the same number.
    if (previous.sourceDigest !== release.sourceDigest) {
      fail(
        context,
        'IMMUTABLE_SOURCE_CHANGED',
        `${at}: source digest differs from the published baseline`,
      );
    }
  }
}

/** A version recorded as withdrawn can never return to published. */
function checkNoRevival(
  context: Context,
  baseline: ReleaseBaseline,
  releases: readonly Release[],
): void {
  for (const release of releases) {
    const at = `${release.adapterId}@${release.version}`;
    if (baseline.withdrawn.includes(at) && release.status === 'published') {
      fail(
        context,
        'WITHDRAWN_REVIVED',
        `${at} was withdrawn and cannot be republished under the same version number.`,
      );
    }
  }
}

/**
 * Update gates from the shared `adapterUpdateBlock`.
 *
 * A published V3 package cannot be downgraded to an older manifest format, an already
 * signed package cannot drop its signature or swap its public key, and a new version
 * number must be higher than the trusted previous one. The trusted previous manifest is
 * the highest release recorded in the release baseline and still present in the catalog.
 */
function checkUpdateRules(
  context: Context,
  baseline: ReleaseBaseline,
  releases: readonly Release[],
  protocol: UpstreamProtocol,
): void {
  const updateBlock = protocol.adapterUpdateBlock;
  const compare = protocol.compareAdapterVersions;
  if (updateBlock === undefined || compare === undefined) return;

  const allByAdapter = new Map<string, Release[]>();
  for (const release of releases) {
    const list = allByAdapter.get(release.adapterId);
    if (list === undefined) allByAdapter.set(release.adapterId, [release]);
    else list.push(release);
  }

  const reported = new Set<string>();
  const report = (
    reason: 'manifest' | 'publisher' | 'version',
    at: string,
    previousVersion: string,
  ): void => {
    const key = `${reason}:${at}`;
    if (reported.has(key)) return;
    reported.add(key);
    if (reason === 'manifest') {
      fail(
        context,
        'UPDATE_FORMAT_DOWNGRADE',
        `${at}: a V3 adapter cannot be downgraded to an older manifest format (previous ${previousVersion})`,
      );
    } else if (reason === 'publisher') {
      fail(
        context,
        'UPDATE_PUBLISHER_KEY_CHANGED',
        `${at}: a signed adapter cannot drop its signature or change its public key (previous ${previousVersion})`,
      );
    } else {
      fail(
        context,
        'UPDATE_VERSION_NOT_INCREASED',
        `${at}: a new version must be higher than the trusted previous version ${previousVersion}`,
      );
    }
  };

  for (const [adapterId, list] of allByAdapter) {
    const sorted = [...list].sort((a, b) => compare(a.version, b.version));
    const published = sorted.filter((release) => release.status === 'published');
    // A candidate (not yet in the published baseline) must also move forward relative to
    // the highest trusted previous release, even if the candidate has a lower number.
    const baselineVersions = Object.keys(baseline.packages)
      .filter((key) => key.startsWith(`${adapterId}@`))
      .map((key) => key.slice(adapterId.length + 1));
    const highestBaseline = baselineVersions.sort(compare).at(-1);
    if (highestBaseline === undefined) continue;

    const previous = sorted.find((release) => release.version === highestBaseline);
    for (const candidate of published) {
      const at = `${adapterId}@${candidate.version}`;
      if (baseline.packages[at] !== undefined) continue;
      if (compare(candidate.version, highestBaseline) <= 0) {
        report('version', at, highestBaseline);
        continue;
      }
      if (previous === undefined) {
        fail(
          context,
          'UPDATE_HISTORY_MISSING',
          `${at}: cannot verify the previous manifest at ${highestBaseline}`,
        );
        continue;
      }
      const reason = updateBlock(previous.manifest, candidate.manifest);
      if (reason !== undefined) {
        report(reason, `${adapterId}@${candidate.version}`, highestBaseline);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export interface ReleaseCheckOptions {
  readonly cwd: string;
  readonly outDir: string;
  readonly contentDir: string;
  readonly generatedDir: string;
  readonly baselinePath: string;
  readonly siteConfigPath: string;
  readonly fixtureIds: readonly string[];
}

export async function runReleaseCheck(options: ReleaseCheckOptions): Promise<Finding[]> {
  const context: Context = {
    cwd: options.cwd,
    outDir: options.outDir,
    contentDir: options.contentDir,
    baselinePath: options.baselinePath,
    findings: [],
  };

  if (existsSync(join(context.outDir, LOCAL_PREVIEW_MARKER))) {
    fail(
      context,
      'LOCAL_PREVIEW',
      'Run pnpm build to generate the release without local adapters.',
    );
  }
  checkDirtyOverride(context);
  await checkRealHandoffContract(context);
  const baseline = await checkBaseline(context);

  const siteConfigRaw = await readJsonIfPresent(options.siteConfigPath);
  const siteConfig = v.parse(SiteConfigSchema, siteConfigRaw);
  checkSiteConfig(context, siteConfig);

  const protocol = await loadUpstreamProtocol(options.generatedDir);
  checkV3Contract(context, protocol);
  const tagsRaw = await readJsonIfPresent(join(options.cwd, 'config', 'tags.json'));
  const vocabulary =
    typeof tagsRaw === 'object' &&
    tagsRaw !== null &&
    'tags' in tagsRaw &&
    Array.isArray(tagsRaw.tags)
      ? tagsRaw.tags.filter((tag): tag is string => typeof tag === 'string')
      : [];

  const catalog = await loadCatalog({
    contentDir: options.contentDir,
    tagVocabulary: vocabulary,
    protocol,
    buildTime: new Date(),
  });
  for (const issue of catalog.issues) {
    fail(context, `CATALOG_${issue.code}`, `${issue.path}: ${issue.detail}`);
  }

  const publishers: readonly Publisher[] = catalog.publishers;
  void publishers;

  await checkSearchIndex(context);
  await checkHeaders(context);
  await checkPackages(context, catalog.releases, protocol);
  if (baseline !== undefined) {
    checkImmutability(context, baseline, catalog.releases);
    checkNoRevival(context, baseline, catalog.releases);
    checkUpdateRules(context, baseline, catalog.releases, protocol);
  }
  await checkNoFixtureLeakage(context, options.fixtureIds);

  // Every route a page links to must have been written, otherwise the site ships with a
  // broken internal link.
  for (const release of catalog.releases) {
    if (release.status !== 'published') continue;
    const summaryRoute = `/adapters/${release.adapterId}/`;
    if (!existsSync(join(context.outDir, outputFileFor(summaryRoute)))) {
      fail(context, 'ROUTE_MISSING', `${summaryRoute} has no generated page`);
    }
  }

  return context.findings;
}
