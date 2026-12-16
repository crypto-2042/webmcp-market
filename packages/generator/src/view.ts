import { t } from './i18n.ts';
import {
  capabilitiesFromManifest,
  chromeHostPatternsFromManifest,
  domainsFromManifest,
  originsFromManifest,
  signingFromManifest,
  toolsFromManifest,
  type CatalogEntry,
  type IndexDetail,
  type ManifestCapabilities,
  type ManifestShape,
  type ManifestToolView,
  type Publisher,
  type Release,
} from '@webmcp-market/catalog';
import { escapeHtml } from './html.ts';

/**
 * View helpers shared by the page builders.
 *
 * Everything a page displays is derived here from records that already passed validation.
 * A page never re-reads a submission field directly, so a fact cannot reach the markup
 * through a path that skipped the checks.
 */

export interface EntryView {
  readonly entry: CatalogEntry;
  readonly publisher: Publisher | undefined;
  /** The release the summary page describes, if the entry has a usable recommendation. */
  readonly recommended: Release | undefined;
  /** Newest published release, used for domains when there is no recommendation. */
  readonly latest: Release | undefined;
}

export function isActive(entry: CatalogEntry): boolean {
  return entry.status === 'active';
}

/**
 * Host-level domain list for an entry.
 *
 * Adapter domains are derived from the package, never from the entry. A native site has no
 * package, so its reviewed domain list on the entry is the only source.
 */
export function entryDomains(view: EntryView): readonly string[] {
  if (view.entry.kind === 'native') return view.entry.domains;
  const source = view.recommended ?? view.latest;
  if (source === undefined) return [];
  return domainsFromManifest(source.manifest as ManifestShape);
}

/**
 * Exact sites for an entry.
 *
 * v2 packages have one exact origin (including a non-default port); v1 packages keep
 * their origin-per-match display. The detail page shows these rather than the host-only
 * search domains so a reader cannot infer a wider scope than the package declares.
 */
export function entryOrigins(view: EntryView): readonly string[] {
  const source = view.recommended ?? view.latest;
  if (source === undefined) return [];
  return originsFromManifest(source.manifest as ManifestShape);
}

/** Exact origins declared by one release, for a version page that may not be current. */
export function releaseOrigins(release: Release): readonly string[] {
  return originsFromManifest(release.manifest as ManifestShape);
}

/** Tool declarations with risk defaulted and the V2/V3 page scope when declared. */
export function entryTools(release: Pick<Release, 'manifest'>): readonly ManifestToolView[] {
  return toolsFromManifest(release.manifest as ManifestShape);
}

/** Author-declared V3 capabilities of one release, or `undefined` for v1/v2. */
export function releaseCapabilities(
  release: Pick<Release, 'manifest'>,
): ManifestCapabilities | undefined {
  return capabilitiesFromManifest(release.manifest as ManifestShape);
}

/** Signature state of one release; v1/v2 and unsigned V3 packages are both unsigned. */
export function releaseSigning(release: Pick<Release, 'manifest'>): {
  readonly signed: boolean;
  readonly publicKey?: string | undefined;
} {
  return signingFromManifest(release.manifest as ManifestShape);
}

/** Chrome host patterns the manifest implies, shown separately from declared capabilities. */
export function releaseHostPatterns(release: Pick<Release, 'manifest'>): readonly string[] {
  return chromeHostPatternsFromManifest(release.manifest as ManifestShape);
}

/**
 * Resolves the Chrome host patterns for a release.
 *
 * Production callers pass the shared upstream `adapterPermissionPatterns`; the local
 * derivation is only the bridge-free fallback used by tests and standalone rendering.
 */
export type HostPatternResolver = (release: Pick<Release, 'manifest'>) => readonly string[];

/**
 * Human-readable label for a risk level.
 *
 * The wording states what the tool may do rather than only naming the level, because
 * "WRITE" alone does not tell a reader whether that means editing a document or
 * transferring money.
 */
export function riskLabel(risk: string): string {
  switch (risk) {
    case 'READ':
      return t('读取（READ）', 'Read (READ)');
    case 'WRITE':
      return t('写入（WRITE）', 'Write (WRITE)');
    case 'CONSEQUENTIAL':
      return t('高影响（CONSEQUENTIAL）', 'High impact (CONSEQUENTIAL)');
    default:
      return risk;
  }
}

export function statusLabel(status: string): string {
  switch (status) {
    case 'active':
      return t('可用', 'Active');
    case 'published':
      return t('已发布', 'Published');
    case 'deprecated':
      return t('已弃用', 'Deprecated');
    case 'withdrawn':
      return t('已下架', 'Withdrawn');
    default:
      return status;
  }
}

export function kindLabel(kind: string): string {
  return kind === 'adapter' ? 'Adapter' : t('原生站点', 'Native site');
}

/** Semantic pill badge for entry kind (Adapter vs Native site). */
export function kindBadge(kind: string): string {
  const variant = kind === 'adapter' ? 'badge-kind-adapter' : 'badge-kind-native';
  return `<span class="badge ${variant}">${escapeHtml(kindLabel(kind))}</span>`;
}

/** Semantic pill badge for entry or release status, carrying text plus a dot indicator. */
export function statusBadge(status: string): string {
  const safeStatus =
    status === 'active' ||
    status === 'published' ||
    status === 'deprecated' ||
    status === 'withdrawn'
      ? status
      : 'other';
  return `<span class="badge badge-status badge-status-${safeStatus}"><span class="status-dot" aria-hidden="true"></span>${escapeHtml(statusLabel(status))}</span>`;
}

/** Semantic pill badge for a declared tool risk level. */
export function riskBadge(risk: string): string {
  const variant =
    risk === 'READ' ? 'risk-read' : risk === 'CONSEQUENTIAL' ? 'risk-consequential' : 'risk-write';
  return `<span class="risk-badge ${variant}">${escapeHtml(riskLabel(risk))}</span>`;
}

/**
 * An external link.
 *
 * `rel="noreferrer noopener"` on every outbound link: the site never needs to receive a
 * referrer or hand a window reference to a third party.
 */
export function externalLink(href: string, label: string, className?: string): string {
  const cls = className === undefined ? '' : ` class="${escapeHtml(className)}"`;
  return `<a href="${escapeHtml(href)}"${cls} rel="noreferrer noopener">${escapeHtml(label)}</a>`;
}

/** A definition list row. Renders the label even when the value is absent. */
export function definition(label: string, value: string): string {
  return `<dt>${escapeHtml(label)}</dt>\n        <dd>${value}</dd>`;
}

/** Escaped text, for values that are plain strings. */
export function text(value: string): string {
  return escapeHtml(value);
}

/**
 * A download link for a package.
 *
 * The path is generated from the verified digest, so the link cannot point at bytes that
 * were not validated. `download` is omitted deliberately: the file is served as
 * `application/json` and the browser's own save flow is what users expect to see.
 */
export function downloadLink(
  release: Pick<Release, 'packagePath'>,
  label = t('下载 JSON', 'Download JSON'),
): string {
  return `<a class="button" href="${escapeHtml(release.packagePath)}">${escapeHtml(label)}</a>`;
}

/** Formats a byte count for display. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${t('字节', 'bytes')}`;
  const kib = bytes / 1024;
  return `${kib.toFixed(1)} KiB${t('（', '(')}${bytes} ${t('字节）', 'bytes)')}`;
}

/** Shortens a digest for display while keeping it copyable in full elsewhere. */
export function shortDigest(digest: string): string {
  return `${digest.slice(0, 12)}…${digest.slice(-8)}`;
}

/** Alias used by the generator orchestration; same derivation as `entryDomains`. */
export const domainsForView = entryDomains;

/**
 * Builds the index detail block for one entry.
 *
 * Shared by the island props and the published index so the two cannot disagree. Only
 * already-public facts are included; package bytes, adapter source, review notes and
 * submission metadata are deliberately excluded.
 */
export function indexDetail(view: EntryView): IndexDetail {
  const { entry, recommended } = view;
  const source = recommended ?? view.latest;

  if (entry.kind === 'native') {
    return {
      recommendedVersion: null,
      tools: [],
      usage: entry.usage.map((step) => ({ title: step.title, body: step.body })),
      supportUrl: entry.supportUrl,
      license: null,
      sourceRepository: null,
      packageBytes: null,
      dataUseSummary: null,
      entryUrl: entry.entryUrl,
      capabilities: entry.capabilities,
      loginRequired: entry.loginRequired,
      verification: {
        testedAt: entry.verification.testedAt,
        agentTabsetVersion: entry.verification.agentTabsetVersion,
        chromeVersion: entry.verification.chromeVersion,
        platform: entry.verification.platform,
        evidenceUrl: entry.verification.evidenceUrl,
      },
      statusReason: entry.statusReason,
    };
  }

  return {
    recommendedVersion: entry.recommendedVersion,
    // Tool declarations come from the released package, never from the entry: the entry
    // does not carry them, which is what stops a listing from overstating a package.
    tools:
      source === undefined
        ? []
        : entryTools(source).map((tool) => ({
            name: tool.name,
            risk: tool.risk as 'READ' | 'WRITE' | 'CONSEQUENTIAL',
          })),
    usage: entry.usage.map((step) => ({ title: step.title, body: step.body })),
    supportUrl: entry.supportUrl,
    license: source?.license ?? null,
    sourceRepository: source?.sourceRepository ?? null,
    packageBytes: source?.packageBytes ?? null,
    dataUseSummary: source?.dataUse.summary ?? null,
    entryUrl: null,
    capabilities: null,
    loginRequired: null,
    verification: null,
    statusReason: entry.statusReason,
  };
}
