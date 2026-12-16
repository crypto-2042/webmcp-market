import { t, localizedPath } from '../i18n.ts';
import {
  CategorySchema,
  EntryStatusSchema,
  compareCatalogTitles,
  type SearchEntry,
} from '@webmcp-market/catalog';
import { escapeHtml, serializeAttributeData } from '../html.ts';
import { entryDomains, kindBadge, statusBadge, statusLabel, type EntryView } from '../view.ts';

/**
 * The catalog index.
 *
 * The full list of entries is rendered into the HTML. Filtering is an enhancement layered
 * on top by the `catalog-filters` island, never the mechanism that produces the list —
 * otherwise the catalog would be empty with JavaScript disabled.
 *
 * The island owns the list it filters, and it receives the same entries through
 * `data-props`. The initial React render therefore reproduces exactly this markup, which
 * is what the no-JavaScript/JavaScript text-equality test asserts.
 */

function domainsLine(domains: readonly string[]): string {
  if (domains.length === 0) return '';
  const items = domains
    .map(
      (domain, index) =>
        `<span class="domain-item">${index > 0 ? `<span class="domain-sep">${t('、', ', ')}</span>` : ''}<code>${escapeHtml(domain)}</code></span>`,
    )
    .join('');
  return `\n          <div class="entry-card-domains">\n            <p class="domains"><span class="domains-label">${t('适用域名：', 'Domains: ')}</span>${items}</p>\n          </div>`;
}

export type HomeEntry = Omit<SearchEntry, 'detail'>;

/** One entry card. Shared by the server-rendered list and asserted against React's. */
function renderEntryItem(entry: HomeEntry, options?: { readonly muted?: boolean }): string {
  const cardClass = options?.muted === true ? 'entry-card entry-card-muted' : 'entry-card';
  return `        <li class="${cardClass}">
          <div class="badge-row">
          <h2 class="entry-card-title"><a href="${escapeHtml(entry.detailPath)}">${escapeHtml(entry.title)}</a></h2>
            ${kindBadge(entry.kind)}
            <span class="meta">${escapeHtml(entry.category)}</span>
            ${entry.status === 'active' ? '' : statusBadge(entry.status)}
          </div>
          <p class="summary">${escapeHtml(entry.summary)}</p>${domainsLine(entry.domains)}
        </li>`;
}

/**
 * Builds the island props.
 *
 * The shape matches `SearchableEntry` in the web package. Only fields the filter uses are
 * sent, and only for entries the page lists.
 */
function islandEntries(views: readonly EntryView[]): HomeEntry[] {
  return views.map((view) => ({
    entryId: view.entry.entryId,
    kind: view.entry.kind,
    title: view.entry.title,
    summary: view.entry.summary,
    category: view.entry.category,
    tags: [...view.entry.tags],
    domains: [...entryDomains(view)],
    status: view.entry.status,
    detailPath:
      view.entry.kind === 'adapter'
        ? `/adapters/${view.entry.entryId}/`
        : `/sites/${view.entry.entryId}/`,
  }));
}

export function renderHome(
  views: readonly EntryView[],
  localEntries: readonly HomeEntry[] = [],
): string {
  const entries = islandEntries(views);
  entries.push(...localEntries);
  // Historical entries remain linked in the default view and support explicit status filters.
  const sorted = entries
    .sort(compareCatalogTitles)
    .map((entry) => ({ ...entry, detailPath: localizedPath(entry.detailPath) }));
  const active = sorted.filter((entry) => entry.status === 'active');
  const others = sorted.filter((entry) => entry.status !== 'active');

  const heading = t(
    '<h1 id="catalog-heading">WebMCP 目录</h1>',
    '<h1 id="catalog-heading">WebMCP catalog</h1>',
  );
  if (!entries.length)
    return `<div class="page-body catalog-home">${heading}
  <p class="empty">${t('暂无已审核条目。', 'No reviewed entries yet. ')}<a href="${localizedPath(`/guides/publish/`)}">${t('查看投稿指南', 'Read the submission guide')}</a></p></div>`;
  const activeList =
    active.length === 0
      ? t(
          '        <p class="empty">暂无可用条目。</p>',
          '        <p class="empty">No active entries.</p>',
        )
      : `        <ul class="entry-list">\n${active.map((view) => renderEntryItem(view)).join('\n')}\n        </ul>`;

  const otherSection =
    others.length === 0
      ? ''
      : `
      <details class="history"${active.length === 0 ? ' open' : ''}>
        <summary>${t('已弃用与已下架（', 'Deprecated and withdrawn (')}${others.length}${t('）', ')')}</summary>
        <ul class="entry-list">
${others.map((view) => renderEntryItem(view, { muted: true })).join('\n')}
        </ul>
      </details>`;

  return `      <div class="page-body catalog-home">
        ${heading}
        <div
          data-island="catalog-filters"
          data-props="${serializeAttributeData({ entries: sorted })}"
        >
          <section class="catalog-section" aria-labelledby="catalog-heading">
${renderFilterControls()}
            <p class="result-count" role="status" aria-live="polite">${t('可用', 'Active')} ${active.length} / ${active.length} ${t('条', 'entries')}</p>
            <noscript>
              <p class="noscript-note">${t('未启用 JavaScript 时筛选控件不可用，但以下条目全部可直接打开。', 'Filters require JavaScript. All entries below can still be opened directly.')}</p>
            </noscript>
${activeList}
          </section>${otherSection}
        </div>
      </div>
`;
}

/**
 * The filter controls, rendered at build time.
 *
 * These must mirror the island's markup exactly: React hydrates this same element, so a
 * structural difference between the two renders would change the page text the moment
 * JavaScript loaded. The `noscript` note above is additive — it explains the degradation
 * without replacing the controls, which stay in the HTML so hydration has something to
 * attach to.
 */
function renderFilterControls(): string {
  const options = (values: readonly string[], labels?: Record<string, string>) =>
    values
      .map(
        (value) =>
          `<option value="${escapeHtml(value)}">${escapeHtml(labels?.[value] ?? value)}</option>`,
      )
      .join('');

  return `            <form class="filters" action="${localizedPath('/')}" method="get" role="search" aria-label="${t('筛选条目', 'Filter entries')}">
              <p class="field field-search">
                <label for="filter-q">${t('搜索', 'Search')}</label>
                <input id="filter-q" name="q" type="search" maxlength="200" value="" disabled placeholder="${t('名称、简介、标签或域名', 'Name, description, tag or domain')}">
              </p>
              <details><summary>${t('筛选', 'Filters')}</summary>
              <div class="filters-row">
                <p class="field">
                  <label for="filter-kind">${t('类型', 'Type')}</label>
                  <select disabled id="filter-kind" name="kind">
                    <option value="">${t('全部', 'All')}</option>${options(['adapter', 'native'], { adapter: 'Adapter', native: t('原生站点', 'Native site') })}
                  </select>
                </p>
                <p class="field">
                  <label for="filter-category">${t('分类', 'Category')}</label>
                  <select disabled id="filter-category" name="category">
                    <option value="">${t('全部', 'All')}</option>${options(CategorySchema.options)}
                  </select>
                </p>
                <p class="field">
                  <label for="filter-status">${t('状态', 'Status')}</label>
                  <select disabled id="filter-status" name="status">
                    <option value="">${t('默认（可用）', 'Default (active)')}</option>${options(EntryStatusSchema.options, Object.fromEntries(EntryStatusSchema.options.map((value) => [value, statusLabel(value)])))}
                  </select>
                </p>
                <p class="field">
                  <label for="filter-domain">${t('域名', 'Domain')}</label>
                  <input disabled id="filter-domain" name="domain" type="text" maxlength="253" value="" aria-describedby="filter-domain-hint">
                  <span id="filter-domain-hint" class="hint">${t('精确匹配，不包含子域。', 'Exact match only. Subdomains are excluded.')}</span>
                </p>
              </div>
              </details>
            </form>
`;
}
