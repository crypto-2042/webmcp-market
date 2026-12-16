import { t, localizedPath } from '../i18n.ts';
import {
  highestRisk,
  type ManifestShape,
  type ManifestToolView,
  type Release,
} from '@webmcp-market/catalog';
import { escapeHtml, renderSourceBlock, serializeAttributeData } from '../html.ts';
import {
  definition,
  downloadLink,
  entryDomains,
  entryOrigins,
  entryTools,
  releaseCapabilities,
  releaseOrigins,
  releaseSigning,
  releaseHostPatterns,
  externalLink,
  formatBytes,
  kindBadge,
  riskBadge,
  shortDigest,
  statusBadge,
  statusLabel,
  text,
  type EntryView,
  type HostPatternResolver,
} from '../view.ts';

/**
 * Whether a handoff action can be offered, and why not when it cannot.
 *
 * Three states rather than a boolean: "the site is not configured for handoff" and "the
 * site is configured but the bundled contract is a placeholder" need different copy, and
 * conflating them would misreport which one is true.
 */
export type HandoffAvailability =
  { readonly kind: 'download-only' } | { readonly kind: 'stub' } | { readonly kind: 'available' };

/**
 * Adapter detail and version pages.
 *
 * The information order is deliberate and follows what a reader needs to decide:
 * what it is, where it runs and what it may do, then how to get it, then how to use it,
 * then the evidence behind the version.
 */

function verificationList(release: Release): string {
  const items = release.verification
    .map(
      (record) => `          <li>
            <p><strong>AgentTabset ${escapeHtml(record.agentTabsetVersion)}</strong> · ${escapeHtml(record.platform)} · Chrome ${escapeHtml(record.chromeVersion)}</p>
            <p class="meta">${t('测试时间：', 'Tested: ')}${escapeHtml(record.testedAt)}</p>
            <p>${escapeHtml(record.notes)}</p>
            <p>${externalLink(record.evidenceUrl, t('查看证据', 'View evidence'), 'inline-cta evidence')}</p>
          </li>`,
    )
    .join('\n');
  return `        <ul class="verification-list">\n${items}\n        </ul>`;
}

/**
 * The declared target sites as links.
 *
 * The href is the package's own origin, not a value from the entry: a listing cannot
 * point at a site the downloaded manifest does not declare. `target="_blank"` is part of
 * the interaction the page promises, and the visible hint states it in words so the
 * behaviour is not conveyed by an icon or by the attribute alone.
 *
 * `data-site-open` is what the page-scoped WebMCP tool activates. It marks only links the
 * generator emitted from a validated origin, so the tool can never be pointed at a URL
 * supplied by a caller.
 */
function siteLinks(origins: readonly string[]): string {
  const items = origins
    .map(
      (origin) => `            <li>
              <a class="site-link" href="${escapeHtml(origin)}" target="_blank" rel="noreferrer noopener" data-site-open data-site-origin="${escapeHtml(origin)}">
                <code>${escapeHtml(origin)}</code>
                <span class="site-link-hint">${t('在新标签页打开', 'Open in a new tab')} <span class="site-link-arrow" aria-hidden="true">↗</span></span>
              </a>
            </li>`,
    )
    .join('\n');
  return `          <ul class="site-links">
${items}
          </ul>`;
}

/** Host-only fallback when a manifest declares no usable origin. Never invents a scheme. */
function domainList(domains: readonly string[]): string {
  return `          <ul class="domains">
${domains.map((domain) => `            <li><code>${escapeHtml(domain)}</code></li>`).join('\n')}
          </ul>`;
}

function schemaDetails(label: string, schema: unknown): string {
  let serialized: string;
  try {
    serialized = JSON.stringify(schema, null, 2) ?? 'null';
  } catch {
    serialized = 'null';
  }
  return `<details class="schema-details"><summary>${escapeHtml(label)}</summary><pre><code>${escapeHtml(serialized)}</code></pre></details>`;
}

function annotationList(tool: ManifestToolView): string {
  const annotations = tool.annotations;
  if (annotations === undefined) return '';
  const entries = Object.entries(annotations).filter(
    (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
  );
  if (entries.length === 0) return '';
  const labels = entries
    .map(
      ([key, value]) =>
        `<code>${escapeHtml(key)}</code> ${escapeHtml(value ? t('是', 'Yes') : t('否', 'No'))}`,
    )
    .join(t('、', ', '));
  return `<p class="meta tool-annotations">${t('声明提示：', 'Annotations: ')}${labels}</p>`;
}

function toolList(release: Pick<Release, 'manifest'>): string {
  const tools = entryTools(release);
  if (tools.length === 0)
    return t(
      '        <p class="meta">该包未声明工具。</p>',
      '        <p class="meta">This package declares no tools.</p>',
    );
  const version = (release.manifest as ManifestShape).schemaVersion;
  const scope =
    version === 3
      ? t('（路径模板）', ' (path template)')
      : version === 2
        ? t('（正则表达式）', ' (regular expression)')
        : '';
  const unrestricted =
    version === 3
      ? t('该来源的全部页面', 'All pages on this origin')
      : t('未声明页面范围', 'No page scope specified');
  const rows = tools
    .map((tool) => {
      const title =
        tool.title === undefined
          ? ''
          : ` <span class="tool-title">${escapeHtml(tool.title)}</span>`;
      const description =
        tool.description === undefined
          ? ''
          : `<p class="tool-description">${escapeHtml(tool.description)}</p>`;
      const input =
        tool.inputSchema === undefined
          ? ''
          : schemaDetails(t('输入 Schema', 'Input schema'), tool.inputSchema);
      const output =
        tool.outputSchema === undefined
          ? ''
          : schemaDetails(t('输出 Schema', 'Output schema'), tool.outputSchema);
      return `            <tr><th scope="row"><code>${escapeHtml(tool.name)}</code>${title}${description}${input}${output}${annotationList(tool)}</th><td>${riskBadge(tool.risk)}</td><td>${tool.pathMatches === undefined ? `<span class="meta">${unrestricted}</span>` : `<code>${escapeHtml(tool.pathMatches)}</code>`}</td></tr>`;
    })
    .join('\n');
  return `        <div class="table-wrap">
          <table class="tool-table">
            <caption>${t('包声明的工具、风险与页面范围', 'Declared tools, risk and page scope')}${scope}</caption>
            <thead><tr><th scope="col">${t('工具', 'Tool')}</th><th scope="col">${t('风险', 'Risk')}</th><th scope="col">${t('页面范围', 'Page scope')}</th></tr></thead>
            <tbody>
${rows}
            </tbody>
          </table>
        </div>`;
}

function booleanLabel(value: boolean): string {
  return value ? t('是', 'Yes') : t('否', 'No');
}

/** Author-declared capabilities, kept visibly separate from Chrome's actual grant. */
function capabilitiesBlock(release: Pick<Release, 'manifest'>): string {
  const capabilities = releaseCapabilities(release);
  if (capabilities === undefined) {
    return t(
      '        <p class="meta">该版本使用 V1/V2 格式，未声明能力。能力是作者声明，不能当作运行时强制限制。</p>',
      '        <p class="meta">This v1/v2 release has no capability declaration. Declarations describe intended behavior and do not enforce runtime limits.</p>',
    );
  }
  const network =
    capabilities.network.length === 0
      ? t('无', 'None')
      : `<ul>${capabilities.network.map((origin) => `<li><code>${escapeHtml(origin)}</code></li>`).join('')}</ul>`;
  return `        <dl class="facts">
${definition(t('DOM 读取', 'Read DOM'), escapeHtml(booleanLabel(capabilities.domRead)))}
${definition(t('DOM 写入', 'Write DOM'), escapeHtml(booleanLabel(capabilities.domWrite)))}
${definition(t('网络目标起源', 'Network origins'), network)}
${definition(t('打开标签页', 'Open tabs'), escapeHtml(booleanLabel(capabilities.openTabs)))}
${definition(t('浏览器存储', 'Browser storage'), escapeHtml(booleanLabel(capabilities.storage)))}
        </dl>
        <p class="meta">${t('以上是作者声明，不是运行时强制限制。审核仍以源码和实际授权为准。', 'The author declares these capabilities. Review the source and actual permissions to assess what the code can do.')}</p>`;
}

/** Chrome host permissions implied by the manifest, separate from declared capabilities. */
function hostPermissionsBlock(
  release: Pick<Release, 'manifest'>,
  resolver?: HostPatternResolver,
): string {
  const patterns = resolver?.(release) ?? releaseHostPatterns(release);
  if (patterns.length === 0) {
    return t(
      '        <p class="meta">未能从该 manifest 派生 Chrome 主机授权范围。</p>',
      '        <p class="meta">Could not derive Chrome host permissions from this manifest.</p>',
    );
  }
  return `          <ul class="host-permissions">
${patterns.map((pattern) => `            <li><code>${escapeHtml(pattern)}</code></li>`).join('\n')}
          </ul>
          <p class="meta">${t('Chrome 主机授权覆盖同一协议和主机的所有端口。扩展按清单限定调用范围。弹窗权限需单独选择，实际授权以浏览器提示为准。', 'Chrome host permissions cover every port on the same scheme and host. The extension limits calls to the manifest scope. Choose pop-up permissions separately and check the browser prompt.')}</p>`;
}

/** Signature status and public key, shown on detail and version pages. */
function signatureBlock(release: Pick<Release, 'manifest'>): string {
  const signing = releaseSigning(release);
  if (!signing.signed || signing.publicKey === undefined) {
    return `        <p class="notice">${t('发布者签名：', 'Publisher signature: ')}<strong>${t('未签名', 'Unsigned')}</strong>${t('。市场不能据此确认作者身份；首次安装请独立核对来源。', '. Verify the source independently before installing. The market cannot confirm the author’s identity.')}</p>`;
  }
  return `        <dl class="facts">
${definition(t('发布者签名', 'Publisher signature'), t('已签名（Ed25519）', 'Signed (Ed25519)'))}
${definition(t('发布者公钥', 'Publisher public key'), `<code class="public-key">${escapeHtml(signing.publicKey)}</code>`)}
        </dl>
        <p class="meta">${t('签名只证明包与该公钥匹配，不证明公钥属于某个真实身份。首次安装请从独立可信渠道核对公钥；升级时已签名包不能移除签名或更换公钥。', 'A signature ties the package to a key. Verify the owner of the key independently before installing. Signed updates must use the same key.')}</p>`;
}

function trustSection(
  release: Pick<Release, 'manifest'>,
  headingId: string,
  resolver?: HostPatternResolver,
): string {
  return `          <section class="surface-card" aria-labelledby="${headingId}">
            <h2 id="${headingId}">${t('能力、签名与主机授权', 'Capabilities, signature and host permissions')}</h2>
            <p class="section-intro">${t('能力是作者声明；下方主机范围由清单推导，不能说明浏览器已经授权。市场不会自动授权、安装或执行脚本。', 'Capabilities come from the author. Host patterns come from the manifest and do not indicate grants. The market never automatically grants access, installs packages or runs scripts.')}</p>
            <h3>${t('声明能力', 'Declared capabilities')}</h3>
${capabilitiesBlock(release)}
            <h3>${t('发布者签名', 'Publisher signature')}</h3>
${signatureBlock(release)}
            <h3>${t('Chrome 主机授权范围', 'Chrome host permissions')}</h3>
${hostPermissionsBlock(release, resolver)}
          </section>`;
}

function jsonEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function listChange(label: string, before: readonly string[], after: readonly string[]): string[] {
  const added = after.filter((value) => !before.includes(value));
  const removed = before.filter((value) => !after.includes(value));
  const changes: string[] = [];
  if (added.length > 0) changes.push(`${label}${t('新增', ' added')} ${added.join(t('、', ', '))}`);
  if (removed.length > 0)
    changes.push(`${label}${t('移除', ' removed')} ${removed.join(t('、', ', '))}`);
  return changes;
}

interface ReleaseDifference {
  readonly source: readonly string[];
  readonly routes: readonly string[];
  readonly network: readonly string[];
  readonly semantics: readonly string[];
  readonly capabilities: readonly string[];
}

/**
 * What changed between two published releases.
 *
 * The categories mirror what a reader has to re-review: where the adapter runs, which
 * routes expose tools, what network targets it declares, and what each tool now means.
 * Values are plain text and escaped by the caller.
 */
function compareReleases(
  previous: Release,
  current: Release,
  resolver?: HostPatternResolver,
): ReleaseDifference {
  const patternsOf = (release: Release) => resolver?.(release) ?? releaseHostPatterns(release);
  const source: string[] = [
    ...listChange(
      t('目标来源', 'Target origins'),
      releaseOrigins(previous),
      releaseOrigins(current),
    ),
    ...listChange(
      t('Chrome 主机授权', 'Chrome host permissions'),
      patternsOf(previous),
      patternsOf(current),
    ),
  ];
  const previousSigning = releaseSigning(previous);
  const currentSigning = releaseSigning(current);
  if (previousSigning.signed !== currentSigning.signed) {
    source.push(
      `${t('签名状态：', 'Signature: ')}${previousSigning.signed ? t('已签名', 'Signed') : t('未签名', 'Unsigned')} → ${currentSigning.signed ? t('已签名', 'Signed') : t('未签名', 'Unsigned')}`,
    );
  } else if (previousSigning.signed && previousSigning.publicKey !== currentSigning.publicKey) {
    source.push(
      `${t('发布者公钥：', 'Publisher public key: ')}${previousSigning.publicKey ?? ''} → ${currentSigning.publicKey ?? ''}`,
    );
  }

  const previousTools = new Map(entryTools(previous).map((tool) => [tool.name, tool]));
  const currentTools = new Map(entryTools(current).map((tool) => [tool.name, tool]));
  const routes: string[] = [];
  const semantics: string[] = [];
  for (const [name] of currentTools) {
    if (!previousTools.has(name)) routes.push(`${t('新增工具', 'Added tool')} ${name}`);
  }
  for (const [name] of previousTools) {
    if (!currentTools.has(name)) routes.push(`${t('移除工具', 'Removed tool')} ${name}`);
  }
  for (const [name, before] of previousTools) {
    const after = currentTools.get(name);
    if (after === undefined) continue;
    const beforePath = before.pathMatches ?? t('全部页面', 'All pages');
    const afterPath = after.pathMatches ?? t('全部页面', 'All pages');
    if (beforePath !== afterPath) {
      routes.push(
        `${t('工具', 'Tool')} ${name} ${t('页面范围：', 'page scope: ')}${beforePath} → ${afterPath}`,
      );
    }
    const fields: string[] = [];
    if (before.risk !== after.risk)
      fields.push(`${t('风险', 'Risk')} ${before.risk} → ${after.risk}`);
    if (before.title !== after.title) fields.push(t('标题变化', 'Title changed'));
    if (before.description !== after.description) fields.push(t('说明变化', 'Description changed'));
    if (!jsonEqual(before.inputSchema, after.inputSchema))
      fields.push(t('输入 Schema 变化', 'Input schema changed'));
    if (!jsonEqual(before.outputSchema, after.outputSchema))
      fields.push(t('输出 Schema 变化', 'Output schema changed'));
    if (!jsonEqual(before.annotations, after.annotations))
      fields.push(t('声明提示变化', 'Annotations changed'));
    if (fields.length > 0)
      semantics.push(`${t('工具', 'Tool')} ${name}${t('：', ': ')}${fields.join(t('；', '; '))}`);
  }

  const network = listChange(
    t('网络目标', 'Network destinations'),
    releaseCapabilities(previous)?.network ?? [],
    releaseCapabilities(current)?.network ?? [],
  );
  const capabilities: string[] = [];
  const beforeCapabilities = releaseCapabilities(previous);
  const afterCapabilities = releaseCapabilities(current);
  if (beforeCapabilities !== undefined && afterCapabilities !== undefined) {
    const labels: readonly [keyof typeof afterCapabilities, string][] = [
      ['domRead', t('DOM 读取', 'Read DOM')],
      ['domWrite', t('DOM 写入', 'Write DOM')],
      ['openTabs', t('打开标签页', 'Open tabs')],
      ['storage', t('浏览器存储', 'Browser storage')],
    ];
    for (const [key, label] of labels) {
      if (key === 'network') continue;
      const before = beforeCapabilities[key];
      const after = afterCapabilities[key];
      if (typeof before === 'boolean' && typeof after === 'boolean' && before !== after) {
        capabilities.push(
          `${label}${t('：', ': ')}${before ? t('是', 'Yes') : t('否', 'No')} → ${after ? t('是', 'Yes') : t('否', 'No')}`,
        );
      }
    }
  }
  return { source, routes, network, semantics, capabilities };
}

function comparisonSection(
  previous: Release,
  current: Release,
  resolver?: HostPatternResolver,
): string {
  const difference = compareReleases(previous, current, resolver);
  const groups: readonly [string, readonly string[]][] = [
    [t('来源', 'Origins'), difference.source],
    [t('路由与页面范围', 'Routes and page scope'), difference.routes],
    [t('网络目标', 'Network destinations'), difference.network],
    [t('工具语义', 'Tool behavior'), difference.semantics],
    [t('能力声明', 'Capability declarations'), difference.capabilities],
  ];
  const present = groups.filter(([, items]) => items.length > 0);
  const body =
    present.length === 0
      ? t(
          '          <p class="meta">与上一已发布版本相比，来源、路由、网络目标和工具语义没有变化。</p>',
          '          <p class="meta">Origins, routes, network destinations and tool behavior are unchanged since the previous published version.</p>',
        )
      : present
          .map(
            ([label, items]) =>
              `          <h3>${escapeHtml(label)}</h3>
          <ul>
${items.map((item) => `            <li>${escapeHtml(item)}</li>`).join('\n')}
          </ul>`,
          )
          .join('\n');
  return `          <section class="surface-card" aria-labelledby="compare-heading">
            <h2 id="compare-heading">${t('与 v', 'Changes since v')}${escapeHtml(previous.version)}${t(' 的差异', '')}</h2>
            <p class="section-intro">${t('更新审核需要重新检查站点范围、路由、网络目标与工具语义的变化。', 'Review any changes in site scope, routes, network destinations and tool behavior before updating.')}</p>
${body}
          </section>`;
}

interface InstallablePackage {
  readonly adapterId: string;
  readonly version: string;
  readonly packagePath: string;
  readonly packageDigest: string;
  readonly status?: Release['status'];
}

/**
 * The download and, when configured, handoff actions for one release.
 *
 * `handoff` is passed in rather than inferred so the three distinct situations stay
 * distinct: the site is download-only, the site is in handoff mode but the contract is
 * still a stub, and handoff is genuinely available. Collapsing the last two would let a
 * placeholder be presented as working integration.
 *
 * When handoff *is* available the button is rendered enabled with its `data-handoff`
 * marker. The island takes over from there: it checks the live origin and drives the
 * open bridge. With JavaScript disabled the button does
 * nothing, which is why the download link is always present beside it.
 */
function actions(
  release: InstallablePackage,
  handoff: HandoffAvailability,
  manifest?: { readonly name?: string | undefined },
): string {
  if (release.status === 'withdrawn') {
    // A withdrawn release has no entry point at all: not a disabled button, not a link to
    // a file that returns 404. The reason is shown instead.
    return `        <p class="notice notice-danger">${t('该版本已下架，不提供下载或安装入口。', 'This version was withdrawn and cannot be downloaded or installed.')}</p>`;
  }
  const download = downloadLink(release);

  if (handoff.kind === 'download-only') {
    return `        <div class="handoff-panel">
          <div class="actions">${download}</div>
          <p class="handoff-state">
            ${t('仅下载（download-only）。请在扩展中导入 JSON 并人工审查。', 'Download only. Import the JSON in the extension and review it manually. ')}<a href="${localizedPath(`/guides/get-started/`)}">${t('查看安装指引', 'Installation guide')}</a>${t('。', '.')}
          </p>
        </div>`;
  }

  if (handoff.kind === 'stub') {
    return `        <div class="handoff-panel">
          <div class="actions">
            <button type="button" class="button primary" disabled aria-describedby="handoff-state">
              ${t('在 AgentTabset 中审查安装', 'Review installation in AgentTabset')}
            </button>
            ${download}
          </div>
          <p id="handoff-state" role="status" aria-live="polite" class="handoff-state">
            ${t('移交未接入：契约仍是占位实现。下载 JSON 可留档或供开发者使用。', 'Handoff is unavailable with this placeholder contract. Download the JSON for reference or development.')}
          </p>
        </div>`;
  }

  // The island takes over this element. Its props carry only what the button needs: the
  // package path (already derived from the verified digest) and the adapter identity this
  // page documents. Every value is build output derived from the validated release;
  // nothing is read from the URL, and there is no extension id at all: the open
  // window.postMessage bridge discovers compatible clients.
  //
  // The identity fields are what make the detail-page status query possible. They are
  // injected only by this function, which is called for adapter detail and version
  // routes; the home and Native pages never mount this island.
  const props = serializeAttributeData({
    packagePath: release.packagePath,
    packageName: manifest?.name ?? release.adapterId,
    adapterId: release.adapterId,
    packageVersion: release.version,
    packageDigest: release.packageDigest,
  });

  return `        <div class="handoff-panel" data-island="handoff-button" data-props="${props}">
          <div class="actions">
            <button
              type="button"
              class="button primary"
              data-handoff="offer"
              disabled
              aria-describedby="handoff-state"
            >
              ${t('在 AgentTabset 中审查安装', 'Review installation in AgentTabset')}
            </button>
            ${download}
          </div>
          <p id="handoff-state" role="status" aria-live="polite" class="handoff-state">
            ${t('移交会把包交给扩展下载并暂存，仍需你在面板中人工审查后才会安装。', 'Handoff lets the extension download and stage the package. Review it in the panel before installing.')}
          </p>
        </div>`;
}

export interface LocalAdapterSummary {
  readonly adapterId: string;
  readonly name: string;
  readonly version: string;
  readonly origin: string | null;
  readonly packagePath: string;
  readonly packageDigest: string;
  readonly manifest: unknown;
}

/**
 * A local preview page for an adapter built from `adapters/`.
 *
 * It deliberately has no release record, verification list or review evidence: it is a
 * build artifact, not a catalog entry. The notice and the download-only action make that
 * boundary visible, and the page only exists in the local preview copy.
 */
export function renderLocalAdapterPage(
  adapter: LocalAdapterSummary,
  handoff: HandoffAvailability,
  hostPatterns?: HostPatternResolver,
): string {
  const origin =
    adapter.origin === null
      ? t(
          '<p class="meta">未声明具体 origin</p>',
          '<p class="meta">No specific origin declared</p>',
        )
      : siteLinks([adapter.origin]);
  return `      <section class="page-hero">
        <div class="page-hero-inner">
          <nav class="breadcrumb" aria-label="${t('面包屑', 'Breadcrumb')}"><a href="${localizedPath(`/`)}">${t('目录', 'Catalog')}</a></nav>
          <h1>${escapeHtml(adapter.name)}</h1>
          <p class="lede">${t('本地构建的 Adapter · v', 'Locally built adapter · v')}${escapeHtml(adapter.version)}</p>
${origin}
          <p class="notice">${t('此包由本地 adapters/ 源码生成，未经审核，仅供本机测试。', 'Built from local adapters/ sources for testing only. This package has not been reviewed.')}</p>
${actions(
  {
    adapterId: adapter.adapterId,
    version: adapter.version,
    packagePath: adapter.packagePath,
    packageDigest: adapter.packageDigest,
  },
  handoff,
  { name: adapter.name },
)}
        </div>
      </section>
      <div class="page-body">
        <section class="surface-card" aria-labelledby="local-adapter-tools">
          <h2 id="local-adapter-tools">${t('工具与页面范围', 'Tools and page scope')}</h2>
${toolList({ manifest: adapter.manifest })}
        </section>
${trustSection({ manifest: adapter.manifest }, 'local-adapter-trust', hostPatterns)}
      </div>`;
}

export function renderAdapterPage(
  view: EntryView,
  releases: readonly Release[],
  options: {
    readonly handoff: HandoffAvailability;
    readonly hostPatterns?: HostPatternResolver | undefined;
  },
): string {
  const { entry } = view;
  if (entry.kind !== 'adapter') throw new Error('renderAdapterPage requires an adapter entry');

  const domains = entryDomains(view);
  const origins = entryOrigins(view);
  const recommended = view.recommended;
  const historical = releases.filter((release) => release.status === 'published');

  const noticeClass = entry.status === 'withdrawn' ? 'notice notice-danger' : 'notice';
  const statusNotice =
    entry.status === 'active'
      ? ''
      : `\n          <p class="${noticeClass}">
            <strong>${escapeHtml(statusLabel(entry.status))}${t('。', '.')}</strong>
            ${entry.statusReason === null ? '' : escapeHtml(entry.statusReason)}
          </p>`;

  const risk = recommended && highestRisk(recommended.manifest as ManifestShape);
  const hosts =
    recommended && (options.hostPatterns?.(recommended) ?? releaseHostPatterns(recommended));
  const recommendedBlock =
    recommended === undefined
      ? `        <section class="surface-card">
          <p class="${noticeClass}">${t('该条目没有推荐版本', 'This entry has no recommended version')}${entry.status === 'withdrawn' ? t('，且已下架', ' and has been withdrawn') : t('，请谨慎选择历史版本', '. Check older versions carefully')}${t('。', '.')}</p>
        </section>`
      : `        <section class="surface-card surface-card-spotlight" aria-labelledby="version-heading">
          <h2 id="version-heading">${t('推荐版本', 'Recommended version')} ${escapeHtml(recommended.version)}</h2>
          <p class="risk-summary">${entryTools(recommended).length} ${t('个工具 · 最高风险', 'tools · Highest risk')} ${risk ? riskBadge(risk) : t('未知', 'Unknown')}</p>
          <p class="meta">${t('主机授权', 'Host permissions')} <code>${escapeHtml(hosts?.length ? hosts.join(t('、', ', ')) : t('未知', 'Unknown'))}</code><br>
            AgentTabset ≥ ${escapeHtml(recommended.minAgentTabsetVersion)} · ${releaseSigning(recommended).signed ? t('有签名', 'Signed') : t('未签名', 'Unsigned')} · <a href="#trust-heading">${t('查看权限和签名', 'Review permissions and signature')}</a>
          </p>
${actions(recommended, options.handoff, recommended.manifest as ManifestShape)}
          <details class="package-facts"><summary>${t('包信息与来源', 'Package details and source')}</summary>
          <dl class="facts">
            ${definition(t('包大小', 'Package size'), escapeHtml(formatBytes(recommended.packageBytes)))}
            ${definition(t('许可证', 'License'), externalLink(recommended.licenseUrl, recommended.license))}
            ${definition(t('源码', 'Source'), `${externalLink(recommended.sourceRepository, t('仓库', 'Repository'))} @ <code>${escapeHtml(recommended.sourceCommit.slice(0, 12))}</code>`)}
            ${definition(t('包摘要', 'Package digest'), `<code title="${escapeHtml(recommended.packageDigest)}">${escapeHtml(shortDigest(recommended.packageDigest))}</code>`)}
          </dl></details>
          <p class="back-link-row"><a class="inline-cta" href="${localizedPath(`/adapters/${escapeHtml(entry.adapterId)}/versions/${escapeHtml(recommended.version)}/`)}">${t('查看该版本详情与源码', 'View version details and source')}</a></p>
        </section>`;

  const domainBlock =
    origins.length > 0
      ? siteLinks(origins)
      : domains.length > 0
        ? domainList(domains)
        : t(
            '          <p class="meta">该包未声明适用的目标网站。</p>',
            '          <p class="meta">This package declares no target sites.</p>',
          );

  const toolsBlock =
    recommended === undefined
      ? t(
          '          <p class="meta">没有推荐版本，无法列出工具。</p>',
          '          <p class="meta">No recommended version is available to list tools from.</p>',
        )
      : toolList(recommended);

  const usage = entry.usage
    .map(
      (step, index) => `          <li>
            <span class="usage-step-num" aria-hidden="true">${index + 1}</span>
            <div class="usage-step-body">
              <h3>${escapeHtml(step.title)}</h3>
              <p>${escapeHtml(step.body)}</p>
            </div>
          </li>`,
    )
    .join('\n');

  const historyRows = historical
    .map(
      (release) =>
        `            <tr>
              <th scope="row"><a href="${localizedPath(`/adapters/${escapeHtml(entry.adapterId)}/versions/${escapeHtml(release.version)}/`)}">${escapeHtml(release.version)}</a></th>
              <td>${escapeHtml(release.publishedAt)}</td>
              <td>${escapeHtml(formatBytes(release.packageBytes))}</td>
            </tr>`,
    )
    .join('\n');

  const history =
    historical.length === 0
      ? ''
      : `
        <section class="surface-card" aria-labelledby="history-heading">
          <h2 id="history-heading">${t('版本历史', 'Version history')}</h2>
          <p class="section-intro">${t('历史版本仅供回退参考，不构成推荐。', 'Older versions are listed for rollback only. We do not recommend them.')}</p>
          <div class="table-wrap">
            <table>
              <caption>${t('已发布版本', 'Published versions')}</caption>
              <thead><tr><th scope="col">${t('版本', 'Version')}</th><th scope="col">${t('发布时间', 'Published')}</th><th scope="col">${t('大小', 'Size')}</th></tr></thead>
              <tbody>
${historyRows}
              </tbody>
            </table>
          </div>
        </section>`;

  const publisher = view.publisher;
  const publisherRow =
    publisher === undefined
      ? ''
      : `            ${definition(t('市场维护者', 'Market maintainer'), `<a href="${localizedPath(`/publishers/${escapeHtml(publisher.publisherId)}/`)}">${escapeHtml(publisher.displayName)}</a>`)}\n`;

  const packageAuthor =
    recommended === undefined
      ? ''
      : `            ${definition(t('包内作者声明', 'Author declared in package'), escapeHtml(String((recommended.manifest as { author?: string }).author ?? t('未声明', 'Unspecified'))))}\n`;

  return `      <section class="page-hero">
        <div class="page-hero-inner">
          <nav class="breadcrumb" aria-label="${t('面包屑', 'Breadcrumb')}">
            <a href="${localizedPath(`/`)}">${t('目录', 'Catalog')}</a>
          </nav>
          <div class="badge-row">
            ${kindBadge('adapter')}
            <span class="badge">${escapeHtml(entry.category)}</span>
            ${statusBadge(entry.status)}
          </div>
          <h1>${escapeHtml(entry.title)}</h1>
          <p class="lede">${escapeHtml(entry.summary)}</p>${statusNotice}
${domainBlock}
        </div>
      </section>

      <div class="page-body">
        <div class="surface-stack">
${recommendedBlock}

          <section class="surface-card" aria-labelledby="tools-heading">
            <h2 id="tools-heading">${t('工具与风险', 'Tools and risks')}</h2>
            <p class="section-intro">${t('以下为包内声明，安装前请在扩展中审查源码与权限。', 'These declarations come from the package. Review the source and permissions in the extension before installing.')}</p>
${toolsBlock}
          </section>

${recommended === undefined ? '' : trustSection(recommended, 'trust-heading', options.hostPatterns)}

          <section class="surface-card" aria-labelledby="usage-heading">
            <h2 id="usage-heading">${t('使用步骤', 'How to use')}</h2>
            <ol class="usage">
${usage}
            </ol>
          </section>

          <section class="surface-card" aria-labelledby="people-heading">
            <h2 id="people-heading">${t('维护者与作者', 'Maintainer and author')}</h2>
            <p class="section-intro">${t('包内作者声明与市场维护者是两件事，分别列出，不互相冒充。', 'The package author and the market maintainer may be different people.')}</p>
            <dl class="facts">
${packageAuthor}${publisherRow}            ${definition(t('支持渠道', 'Support'), externalLink(entry.supportUrl, entry.supportUrl))}
            </dl>
          </section>${history}
        </div>
      </div>`;
}

export function renderVersionPage(
  view: EntryView,
  release: Release,
  isRecommended: boolean,
  source: string,
  options: {
    readonly handoff: HandoffAvailability;
    readonly previous?: Release | undefined;
    readonly hostPatterns?: HostPatternResolver | undefined;
  },
): string {
  const { entry } = view;
  if (entry.kind !== 'adapter') throw new Error('renderVersionPage requires an adapter entry');

  const historicalNotice = isRecommended
    ? ''
    : `\n          <p class="notice${release.status === 'withdrawn' ? ' notice-danger' : ''}">
            <strong>${t('历史版本。', 'Historical version. ')}</strong>${t('这不是当前推荐版本，可能缺少修复或包含已弃用的行为。', 'This version may lack fixes or include deprecated behavior. Check the recommended version.')}
            ${release.status === 'withdrawn' ? t('该版本已被下架，不提供下载。', 'This version has been withdrawn and is unavailable for download.') : ''}
          </p>`;

  const withdrawal =
    release.status === 'withdrawn' && release.withdrawalReason !== null
      ? `\n          <p class="notice notice-danger">${t('下架原因：', 'Reason for withdrawal: ')}${escapeHtml(release.withdrawalReason)}</p>`
      : '';

  const versionBadge = isRecommended
    ? t(
        '<span class="badge badge-recommended">推荐版本</span>',
        '<span class="badge badge-recommended">Recommended version</span>',
      )
    : t(
        '<span class="badge badge-historical">历史版本</span>',
        '<span class="badge badge-historical">Historical version</span>',
      );

  const dataUse =
    release.dataUse.destinations.length === 0
      ? `          <p class="meta">${t('声明不向任何外部目标发送数据。这是维护者对照源码审核的结果，不是运行时强制的网络限制。', 'The maintainer reviewed the source and found no declared external data transfers. This finding does not enforce network restrictions at runtime.')}</p>`
      : `          <p class="meta">${t('声明可能外发数据的目标：', 'Declared destinations for outgoing data:')}</p>
          <ul>
${release.dataUse.destinations.map((url) => `            <li>${externalLink(url, url)}</li>`).join('\n')}
          </ul>
          <p class="meta">${t('这是审核声明，不是运行时强制的网络白名单。', 'This review statement does not enforce a network allowlist at runtime.')}</p>`;

  const manifest = release.manifest as {
    name?: string;
    matches?: readonly string[];
    tools?: readonly { name: string; risk?: string }[];
  };

  return `      <section class="page-hero">
        <div class="page-hero-inner">
          <nav class="breadcrumb" aria-label="${t('面包屑', 'Breadcrumb')}">
            <a href="${localizedPath(`/`)}">${t('目录', 'Catalog')}</a>
            <span class="breadcrumb-sep" aria-hidden="true">/</span>
            <a href="${localizedPath(`/adapters/${escapeHtml(entry.adapterId)}/`)}">${escapeHtml(entry.title)}</a>
            <span class="breadcrumb-sep" aria-hidden="true">/</span>
            <span>${t('版本', 'Version')} ${escapeHtml(release.version)}</span>
          </nav>
          <div class="badge-row">
            ${kindBadge('adapter')}
            <span class="badge"><code>${escapeHtml(entry.adapterId)}</code></span>
            ${statusBadge(release.status)}
            ${versionBadge}
          </div>
          <h1>${escapeHtml(entry.title)} ${t('— 版本', '— Version')} ${escapeHtml(release.version)}</h1>${historicalNotice}${withdrawal}
        </div>
      </section>

      <div class="page-body">
        <div class="surface-stack">
          <section class="surface-card surface-card-spotlight" aria-labelledby="actions-heading">
            <h2 id="actions-heading">${t('版本变更与获取', 'Changes and downloads')}</h2>
            <p class="changelog" id="changelog-heading">${escapeHtml(release.changelog)}</p>
            ${options.previous === undefined ? '' : `<p><a href="#compare-heading">${t('对照 v', 'Compare permissions and tools with v')}${escapeHtml(options.previous.version)} ${t('的权限和工具变化', '')}</a></p>`}
${actions(release, options.handoff, release.manifest as ManifestShape)}
          </section>

${options.previous === undefined ? '' : comparisonSection(options.previous, release, options.hostPatterns)}

          <section class="surface-card" aria-labelledby="datause-heading">
            <h2 id="datause-heading">${t('数据使用', 'Data use')}</h2>
            <p>${escapeHtml(release.dataUse.summary)}</p>
${dataUse}
          </section>

          <section class="surface-card" aria-labelledby="facts-heading">
            <h2 id="facts-heading">${t('版本信息', 'Version details')}</h2>
            <dl class="facts">
              ${definition(t('发布时间', 'Published'), escapeHtml(release.publishedAt))}
              ${definition(t('包大小', 'Package size'), escapeHtml(formatBytes(release.packageBytes)))}
              ${definition(t('最低 AgentTabset 版本', 'Minimum AgentTabset version'), `<code>${escapeHtml(release.minAgentTabsetVersion)}</code>`)}
              ${definition(t('许可证', 'License'), externalLink(release.licenseUrl, release.license))}
              ${definition(t('源码仓库', 'Source repository'), externalLink(release.sourceRepository, release.sourceRepository))}
              ${definition(t('源码 revision', 'Source revision'), `<code>${escapeHtml(release.sourceCommit)}</code>`)}
              ${definition(t('源码摘要', 'Source digest'), `<code>${escapeHtml(release.sourceDigest)}</code>`)}
              ${definition(t('包摘要', 'Package digest'), `<code>${escapeHtml(release.packageDigest)}</code>`)}
              ${definition(t('分发路径', 'Distribution path'), `<code>${escapeHtml(release.packagePath)}</code>`)}
              ${definition(t('包内名称', 'Package name'), escapeHtml(manifest.name ?? ''))}
              ${definition(t('目标网站', 'Target websites'), escapeHtml(releaseOrigins(release).join(t('、', ', ')) || (manifest.matches ?? []).join(t('、', ', '))))}
            </dl>
          </section>

          <section class="surface-card" aria-labelledby="version-tools-heading">
            <h2 id="version-tools-heading">${t('此版本的工具', 'Tools in this version')}</h2>
${toolList(release)}
          </section>

${trustSection(release, 'version-trust-heading', options.hostPatterns)}

          <section class="surface-card" aria-labelledby="review-heading">
            <h2 id="review-heading">${t('审核与测试', 'Review and testing')}</h2>
            <dl class="facts">
              ${definition(t('审核人', 'Reviewer'), escapeHtml(release.review.reviewerId))}
              ${definition(t('审核时间', 'Reviewed'), escapeHtml(release.review.reviewedAt))}
              ${definition(t('审核证据', 'Review evidence'), externalLink(release.review.evidenceUrl, t('查看证据', 'View evidence'), 'inline-cta'))}
            </dl>
            <p class="section-intro">${t('一条记录只代表它所描述的运行环境，不能外推到其他平台或原生 API 支持。', 'This record only covers the environment tested. It does not establish compatibility with other platforms or native APIs.')}</p>
${verificationList(release)}
          </section>

          <section class="surface-card" aria-labelledby="source-heading">
            <h2 id="source-heading">${t('源码（纯文本）', 'Source (plain text)')}</h2>
            <p class="section-intro">
              ${t('以下为包内源码原文，仅作展示。页面不执行它，也不提供运行按钮。', 'The page displays the original source as text and never executes it.')}
              ${t('请对照包摘要确认与所审核内容一致。', 'Check the package digest against the reviewed copy.')}
            </p>
            <div class="source-viewer">
              <div class="source-viewer-bar">
                <span class="source-viewer-label">index.js</span>
                <span>${t('只读纯文本 · 不执行', 'Read only · Never executed')}</span>
              </div>
              ${renderSourceBlock(source)}
            </div>
          </section>

          <p class="back-link-row">
            <a class="back-link" href="${localizedPath(`/adapters/${escapeHtml(entry.adapterId)}/`)}">${t('返回', 'Back to')} ${escapeHtml(entry.title)}</a>
          </p>
        </div>
      </div>`;
}

export { text };
