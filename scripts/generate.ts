import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import * as v from 'valibot';
import {
  CatalogIndexSchema,
  EntryIdSchema,
  MAX_INDEX_BYTES,
  SiteConfigSchema,
  serializeCatalogIndex,
  type CatalogEntry,
  type Publisher,
  type Release,
  type SearchEntry,
  compareVersions,
} from '@webmcp-market/catalog';
import {
  ALL_GUIDES,
  t,
  localizedPath,
  locale,
  englishGuides,
  LOCAL_PREVIEW_DIR,
  LOCAL_PREVIEW_MARKER,
  type HandoffAvailability,
  type EntryView,
  type HostPatternResolver,
  type HomeEntry,
  STATIC_ROUTES,
  adapterPath,
  assetTags,
  domainsForView,
  outputFileFor,
  publisherPath,
  readAssetManifest,
  releaseHostPatterns,
  removeAssetManifest,
  renderAdapterPage,
  renderGuide,
  renderHome,
  renderLocalAdapterPage,
  renderNativePage,
  renderNotFound,
  renderPage,
  indexDetail,
  renderHeadersFile,
  renderPublisherPage,
  renderVersionPage,
  sitePath,
  versionPath,
} from '@webmcp-market/generator';
import { loadCatalog } from './catalog-loader.ts';
import { readLocalAdapterIndex, type LocalAdapterIndexEntry } from './build-adapters.ts';
import {
  AGENT_TABSET_LOCK_PATH,
  loadUpstreamProtocol,
  parseAgentTabsetLock,
  packagePath,
  type UpstreamProtocol,
} from '../packages/contracts/src/index.ts';

/**
 * Static site generation.
 *
 * Reads the validated catalog and writes one complete HTML document per route. Every page
 * is self-contained: hosting needs no SPA rewrite, a missing file correctly 404s, and the
 * catalog is readable without JavaScript because the content is in the markup.
 */

interface Cli {
  readonly contentDir: string;
  readonly generatedDir: string;
  readonly outDir: string;
  readonly assetsDir: string;
  readonly basePath: string;
  /** True for the local handoff preview that also carries adapters/ sources. */
  readonly localPreview: boolean;
  /** Site configuration to read. Handoff previews select `config/site.handoff.json`. */
  readonly siteConfig: string;
}

function parseArgs(argv: readonly string[]): Cli {
  const values = new Map<string, string>();
  let localPreview = false;
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === '--local-preview') {
      localPreview = true;
      continue;
    }
    const value = argv[index + 1];
    if (key === undefined || value === undefined)
      throw new Error(`Missing value for ${String(key)}`);
    values.set(key, value);
    index += 1;
  }
  return {
    contentDir: resolve(values.get('--content-dir') ?? 'content'),
    generatedDir: resolve(values.get('--generated-dir') ?? '.generated'),
    outDir: resolve(values.get('--out-dir') ?? 'dist'),
    assetsDir: resolve(values.get('--assets-dir') ?? 'dist'),
    localPreview,
    // Fixture builds are served from a subdirectory, so links must be absolute from the
    // host root in both cases; this only affects where files land.
    basePath: values.get('--base-path') ?? '',
    // Handoff previews select a separate configuration so they can exercise the
    // bridge without editing the production settings.
    siteConfig: resolve(values.get('--site-config') ?? join('config', 'site.json')),
  };
}

const TagsSchema = v.strictObject({
  schemaVersion: v.literal(1),
  tags: v.array(v.string()),
});

/** Resolves the release an entry should describe on its summary page. */
function pickReleases(
  entry: CatalogEntry,
  releases: readonly Release[],
): { recommended: Release | undefined; latest: Release | undefined } {
  if (entry.kind !== 'adapter') return { recommended: undefined, latest: undefined };

  const mine = releases.filter((release) => release.adapterId === entry.adapterId);
  const published = mine.filter((release) => release.status === 'published');

  const recommended =
    entry.recommendedVersion === null
      ? undefined
      : published.find((release) => release.version === entry.recommendedVersion);

  // Newest published version, used for domain derivation when nothing is recommended.
  // Compared numerically so 1.10.0 sorts above 1.9.0.
  let latest: Release | undefined;
  for (const release of published) {
    if (latest === undefined || compareVersions(release.version, latest.version) > 0)
      latest = release;
  }

  return { recommended, latest };
}

function buildViews(
  entries: readonly CatalogEntry[],
  releases: readonly Release[],
  publishers: readonly Publisher[],
): EntryView[] {
  return entries.map((entry) => {
    const { recommended, latest } = pickReleases(entry, releases);
    return {
      entry,
      publisher: publishers.find((publisher) => publisher.publisherId === entry.publisherId),
      recommended,
      latest,
    };
  });
}

function toSearchEntry(view: EntryView, detailPath: string): SearchEntry {
  return {
    entryId: view.entry.entryId,
    kind: view.entry.kind,
    title: view.entry.title,
    summary: view.entry.summary,
    category: view.entry.category,
    tags: [...view.entry.tags],
    domains: [...domainsForView(view)],
    status: view.entry.status,
    detailPath,
    detail: indexDetail(view),
  };
}

function detailPathFor(entry: CatalogEntry): string {
  return entry.kind === 'adapter' ? adapterPath(entry.entryId) : sitePath(entry.entryId);
}

function manifestName(manifest: unknown, fallback: string): string {
  if (typeof manifest !== 'object' || manifest === null || !('name' in manifest)) return fallback;
  return typeof manifest.name === 'string' && manifest.name !== '' ? manifest.name : fallback;
}

function hostDomains(origin: string | null): string[] {
  if (origin === null) return [];
  try {
    return [new URL(origin).hostname];
  } catch {
    return [];
  }
}

async function write(outDir: string, routePath: string, html: string): Promise<void> {
  const target = join(outDir, outputFileFor(localizedPath(routePath)));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, html, 'utf8');
}

async function main(): Promise<void> {
  const cwd = process.cwd();
  const cli = parseArgs(process.argv.slice(2));
  const outDir = join(cli.outDir, cli.basePath);

  const tagsRaw: unknown = JSON.parse(await readFile(join(cwd, 'config', 'tags.json'), 'utf8'));
  const tags = v.parse(TagsSchema, tagsRaw);
  const siteConfig = v.parse(SiteConfigSchema, JSON.parse(await readFile(cli.siteConfig, 'utf8')));
  const lock = parseAgentTabsetLock(
    JSON.parse(await readFile(join(cwd, AGENT_TABSET_LOCK_PATH), 'utf8')),
  );
  const protocol: UpstreamProtocol = await loadUpstreamProtocol(cli.generatedDir);
  const hostPatterns: HostPatternResolver = (release) =>
    protocol.adapterPermissionPatterns?.(release.manifest) ?? releaseHostPatterns(release);

  const catalog = await loadCatalog({
    contentDir: cli.contentDir,
    tagVocabulary: tags.tags,
    protocol,
    buildTime: new Date(),
  });

  if (catalog.issues.length > 0) {
    for (const item of catalog.issues) {
      process.stderr.write(`  [${item.code}] ${item.path}: ${item.detail}\n`);
    }
    throw new Error(
      `Refusing to generate from an invalid catalog (${catalog.issues.length} issues)`,
    );
  }

  const manifest = await readAssetManifest(cli.assetsDir);
  const tags2 = assetTags(manifest);
  const siteOrigin = siteConfig.siteOrigin;
  // The three states are derived once, from two independent facts: whether the site is
  // configured for handoff, and whether the lock pins a revision that actually exports the
  // response schema. The lock is read rather than the emitted module because that module
  // imports a private package TypeScript cannot resolve, and the lock is the authority on
  // what was pinned anyway.
  //
  // Keeping the states distinct matters: a stub must never be presented as working
  // integration, and a configured site must not be described as download-only.
  const handoffIsStub = lock.handoffRevision === null;
  const handoff: HandoffAvailability =
    siteConfig.mode !== 'handoff' || siteOrigin === null
      ? { kind: 'download-only' }
      : handoffIsStub
        ? { kind: 'stub' }
        : { kind: 'available' };

  if (cli.localPreview && siteConfig.mode !== 'handoff') {
    throw new Error('--local-preview requires a handoff site config.');
  }

  const indexedAdapters: readonly LocalAdapterIndexEntry[] = cli.localPreview
    ? ((await readLocalAdapterIndex(join(cli.generatedDir, 'adapters', 'index.json')))?.adapters ??
      [])
    : [];
  // Published sources are already represented by their reviewed catalog entry. A new
  // version of an existing adapter would collide with that entry's route, so the local
  // preview leaves it to the catalog and the package stays available for direct import.
  const localAdapters = indexedAdapters.filter((adapter) => {
    if (adapter.matchesContentPackage) return false;
    if (catalog.entries.some((entry) => entry.entryId === adapter.adapterId)) {
      process.stderr.write(
        `warning: local adapter ${adapter.adapterId} is already a catalog entry; ` +
          'its package is built but not added as a duplicate local page.\n',
      );
      return false;
    }
    return true;
  });
  const localOutDir = outDir;
  if (!cli.localPreview && outDir === resolve('dist')) {
    await rm(resolve(LOCAL_PREVIEW_DIR), { recursive: true, force: true });
  }

  const views = buildViews(catalog.entries, catalog.releases, catalog.publishers);

  /** Wraps a body in the page shell with the metadata for that route. */
  // Every page carries the bootstrap, not only the home page: the handoff island reads the
  // mode, compiled origin and extension install URL from it, and a detail page without it
  // would silently fall back to download-only. The install URL is maintainer-controlled
  // configuration, never a value taken from the URL or the catalog.
  const bootstrap =
    siteConfig.mode === 'handoff'
      ? {
          mode: siteConfig.mode,
          siteOrigin,
          extensionInstallUrl: siteConfig.extensionInstallUrl,
        }
      : { mode: siteConfig.mode, siteOrigin, extensionInstallUrl: null };
  const page = (routePath: string, title: string, description: string, body: string) =>
    renderPage({
      meta: { title, description, path: routePath },
      siteOrigin,
      assetTags: tags2,
      body,
      bootstrap,
    });

  const homePage = (localEntries: readonly HomeEntry[] = []) =>
    page(
      STATIC_ROUTES.home,
      t('WebMCP Market — WebMCP 目录', 'WebMCP Market — WebMCP catalog'),
      t(
        '检索网站能力、查看版本与风险、下载 Adapter 包，并在扩展中人工审查后安装。',
        'Find site capabilities, compare versions and risks, and download adapters for manual review in the extension.',
      ),
      renderHome(views, localEntries),
    );

  let written = 0;
  const routes: string[] = [];

  for (const language of ['zh-CN', 'en'] as const) {
    await locale.run(language, async () => {
      await write(outDir, STATIC_ROUTES.home, homePage());
      routes.push(STATIC_ROUTES.home);
      written += 1;

      // Static guides.
      for (const guide of language === 'en' ? englishGuides : ALL_GUIDES) {
        await write(
          outDir,
          guide.path,
          page(guide.path, `${guide.title} — WebMCP Market`, guide.description, renderGuide(guide)),
        );
        routes.push(guide.path);
        written += 1;
      }

      // Entry pages.
      for (const view of views) {
        const { entry } = view;
        if (entry.kind === 'adapter') {
          const releases = catalog.releases.filter(
            (release) => release.adapterId === entry.adapterId,
          );
          const summaryPath = adapterPath(entry.entryId);
          await write(
            outDir,
            summaryPath,
            page(
              summaryPath,
              `${entry.title} — WebMCP Market`,
              entry.summary,
              renderAdapterPage(view, releases, { handoff, hostPatterns }),
            ),
          );
          routes.push(summaryPath);
          written += 1;

          const publishedAscending = releases
            .filter((release) => release.status === 'published')
            .sort((a, b) => compareVersions(a.version, b.version));
          for (const release of releases) {
            const path = versionPath(entry.adapterId, release.version);
            // The source is shown as text. Reading it here does not execute anything.
            const source = await readPackageSource(
              cli.contentDir,
              entry.adapterId,
              release.version,
            );
            const previous = publishedAscending
              .filter((item) => compareVersions(item.version, release.version) < 0)
              .at(-1);
            await write(
              outDir,
              path,
              page(
                path,
                `${entry.title} ${release.version} — WebMCP Market`,
                `${t('版本', 'Version')} ${release.version} ${t('的详细信息、审核证据与源码。', ' details, review evidence and source.')}`,
                renderVersionPage(
                  view,
                  release,
                  entry.recommendedVersion === release.version,
                  source,
                  {
                    handoff,
                    hostPatterns,
                    ...(previous === undefined ? {} : { previous }),
                  },
                ),
              ),
            );
            routes.push(path);
            written += 1;
          }
        } else {
          const path = sitePath(entry.entryId);
          await write(
            outDir,
            path,
            page(path, `${entry.title} — WebMCP Market`, entry.summary, renderNativePage(view)),
          );
          routes.push(path);
          written += 1;
        }
      }

      // Publisher pages.
      for (const publisher of catalog.publishers) {
        const authored = catalog.entries.filter(
          (entry) => entry.publisherId === publisher.publisherId,
        );
        const path = publisherPath(publisher.publisherId);
        await write(
          outDir,
          path,
          page(
            path,
            `${publisher.displayName} — WebMCP Market`,
            `${publisher.displayName} ${t('在 WebMCP Market 上列出的条目。', ' listings on WebMCP Market.')}`,
            renderPublisherPage(publisher, authored),
          ),
        );
        routes.push(path);
        written += 1;
      }

      // 404.
      await write(
        outDir,
        '/404.html',
        renderNotFound(
          tags2,
          siteOrigin,
          t(
            '该页面不存在，或对应的条目与版本已被移除。',
            'This page does not exist or the entry or version has been removed.',
          ),
        ),
      );
      written += 1;

      const localEntries: HomeEntry[] = [];

      for (const adapter of localAdapters) {
        const identity = {
          adapterId: adapter.adapterId,
          version: adapter.version,
          packageDigest: adapter.packageDigest,
        };
        const path = protocol.adapterPackagePath?.(identity) ?? packagePath(identity);
        if (language === 'zh-CN') {
          const packageText = await readFile(join(cwd, adapter.packageFile), 'utf8');
          await write(localOutDir, path, packageText);
        }

        const route = adapterPath(adapter.adapterId);
        const name = manifestName(adapter.manifest, adapter.adapterId);
        await write(
          localOutDir,
          route,
          page(
            route,
            `${name} ${t('— 本地预览', '— Local preview')}`,
            t('本地构建的 Adapter 包，未经审核。', 'Unreviewed adapter package built locally.'),
            renderLocalAdapterPage(
              {
                adapterId: adapter.adapterId,
                name,
                version: adapter.version,
                origin: adapter.origin,
                packagePath: path,
                packageDigest: adapter.packageDigest,
                manifest: adapter.manifest,
              },
              handoff,
              hostPatterns,
            ),
          ),
        );
        localEntries.push({
          entryId: v.parse(EntryIdSchema, adapter.adapterId),
          kind: 'adapter',
          title: name,
          summary: t(
            '本地构建的 Adapter，未经审核，仅用于本机测试。',
            'Unreviewed local adapter for testing only.',
          ),
          category: 'other',
          tags: [],
          domains: hostDomains(adapter.origin),
          status: 'active',
          detailPath: route,
        });
      }

      if (localEntries.length > 0) {
        await write(localOutDir, STATIC_ROUTES.home, homePage(localEntries));
      }
    });
  }
  // Package files. Written last so a page can never reference a package that was not
  // emitted, and withdrawn releases are skipped entirely: their path must not resolve.
  let packages = 0;
  for (const release of catalog.releases) {
    if (release.status !== 'published') continue;
    const canonical = await readPackageCanonical(cli.contentDir, release, protocol);
    const target = join(outDir, release.packagePath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, canonical, 'utf8');
    packages += 1;
  }

  // Hosting headers. Written as a build artifact so the caching and CSP rules cannot
  // drift from the route layout they apply to.
  await writeFile(join(outDir, '_headers'), renderHeadersFile(), 'utf8');

  // Search index. Built from validated records only, and asserted against the size cap.
  const searchEntries = views.map((view) => toSearchEntry(view, detailPathFor(view.entry)));
  const indexJson = serializeCatalogIndex(searchEntries);
  const indexBytes = Buffer.byteLength(indexJson, 'utf8');
  if (indexBytes > MAX_INDEX_BYTES) {
    throw new Error(
      `Search index is ${indexBytes} bytes, over the ${MAX_INDEX_BYTES} byte cap. ` +
        'The index needs re-planning rather than silent truncation.',
    );
  }
  const indexPath = join(outDir, 'catalog', 'v1', 'index.json');
  await mkdir(dirname(indexPath), { recursive: true });
  await writeFile(indexPath, indexJson, 'utf8');

  // Re-validate what was just written, so a serialization mistake cannot ship.
  const reread: unknown = JSON.parse(await readFile(indexPath, 'utf8'));
  v.parse(CatalogIndexSchema, reread);

  // Remove the manifest only from the published output, and only after every page has
  // consumed it. Deleting it earlier would make a second generate run fail even though
  // nothing is wrong.
  await removeAssetManifest(outDir);

  if (cli.localPreview) {
    await writeFile(join(localOutDir, LOCAL_PREVIEW_MARKER), 'local preview\n', 'utf8');
  }

  if (localAdapters.length > 0) {
    process.stdout.write(`Local adapter preview generated in ${localOutDir}.\n`);
  }

  process.stdout.write(
    `Generated ${written} pages, ${routes.length} routes, ${packages} packages, and ` +
      `/catalog/v1/index.json (${indexBytes} bytes, ${searchEntries.length} entries).\n`,
  );
}

/**
 * Re-serializes a submission's package with the shared serializer.
 *
 * The written bytes are therefore canonical rather than a copy of whatever formatting the
 * contributor committed, and they are re-parsed and re-digested afterwards so the file on
 * disk is proven to match the digest in its own path. Nothing here evaluates `source`.
 */
async function readPackageCanonical(
  contentDir: string,
  release: Release,
  protocol: UpstreamProtocol,
): Promise<string> {
  const { adapterId, version } = release;
  const path = join(contentDir, 'releases', adapterId, version, 'package.json');
  const pack = protocol.parseAdapterBundle(await readFile(path, 'utf8'));
  const canonical = protocol.serializeAdapterBundle(pack);

  // Round-trip: parse and digest what is about to be written.
  const reparsed = protocol.parseAdapterBundle(canonical);
  const digests = await protocol.adapterDigests(reparsed);
  const manifest = protocol.parseAdapterManifest((reparsed as { manifest: unknown }).manifest) as {
    id: string;
    version: string;
  };

  if (manifest.id !== adapterId || manifest.version !== version) {
    throw new Error(`Package identity mismatch for ${adapterId}@${version}`);
  }

  const expected = protocol.adapterPackagePath?.({
    adapterId,
    version,
    packageDigest: digests.packageDigest,
  });
  if (
    expected !== release.packagePath ||
    digests.packageDigest !== release.packageDigest ||
    digests.sourceDigest !== release.sourceDigest ||
    Buffer.byteLength(canonical, 'utf8') !== release.packageBytes
  ) {
    throw new Error(`Package differs from the validated release for ${adapterId}@${version}`);
  }
  return canonical;
}

/** Reads a submission's package source for display. Never evaluated. */
async function readPackageSource(
  contentDir: string,
  adapterId: string,
  version: string,
): Promise<string> {
  const path = join(contentDir, 'releases', adapterId, version, 'package.json');
  const raw: unknown = JSON.parse(await readFile(path, 'utf8'));
  if (typeof raw === 'object' && raw !== null && 'source' in raw) {
    const source = raw.source;
    if (typeof source === 'string') return source;
  }
  throw new Error(`Package at ${path} has no string source`);
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Generation failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
