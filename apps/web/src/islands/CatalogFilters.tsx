import { t } from '../lib/i18n.ts';
import { useEffect, useRef, useMemo, useState, type ChangeEvent } from 'react';
import {
  CATEGORIES,
  DEFAULT_STATUS,
  KINDS,
  MAX_QUERY_LENGTH,
  STATUSES,
  filterEntries,
  type SearchableEntry,
} from '../lib/search.ts';
import { parseQuery, queryHref, serializeQuery, type SearchQuery } from '../lib/query.ts';

interface Props {
  readonly entries?: readonly SearchableEntry[];
}

export default function CatalogFilters({ entries = [] }: Props) {
  const [query, setQuery] = useState<SearchQuery>({ q: '' });
  const filters = useRef<HTMLDetailsElement>(null);
  const filterCount = [query.kind, query.category, query.status, query.domain].filter(
    Boolean,
  ).length;
  const status = query.status ?? DEFAULT_STATUS;
  const visible = useMemo(
    () => filterEntries(entries, { ...query, status }),
    [entries, query, status],
  );
  const statusTotal = entries.filter((entry) => entry.status === status).length;
  const isFiltered = serializeQuery(query) !== '';
  const historical = isFiltered ? [] : entries.filter((entry) => entry.status !== DEFAULT_STATUS);

  useEffect(() => {
    const restoreQuery = () => {
      const restored = parseQuery(new URLSearchParams(window.location.search)).query;
      if (filters.current)
        filters.current.open = Boolean(
          restored.kind ?? restored.category ?? restored.status ?? restored.domain,
        );
      setQuery(restored);
    };
    // Apply the address bar after the first render, which matches the static catalog.
    const frame = window.requestAnimationFrame(restoreQuery);
    window.addEventListener('popstate', restoreQuery);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('popstate', restoreQuery);
    };
  }, []);

  const applyQuery = (next: SearchQuery) => {
    window.history.replaceState(
      window.history.state,
      '',
      queryHref(window.location.pathname, next) + window.location.hash,
    );
    setQuery(next);
  };

  const update = (patch: Partial<SearchQuery>) => {
    applyQuery({ ...query, ...patch });
  };

  const onText = (event: ChangeEvent<HTMLInputElement>) => {
    update({ q: event.target.value });
  };

  return (
    <>
      <section className="catalog-section" aria-labelledby="catalog-heading">
        <form
          className="filters"
          action={t('/', '/en/')}
          method="get"
          role="search"
          aria-label={t('筛选条目', 'Filter entries')}
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <p className="field field-search">
            <label htmlFor="filter-q">{t('搜索', 'Search')}</label>
            <input
              id="filter-q"
              name="q"
              type="search"
              maxLength={MAX_QUERY_LENGTH}
              value={query.q}
              onChange={onText}
              placeholder={t('名称、简介、标签或域名', 'Name, description, tag or domain')}
            />
          </p>

          <details ref={filters}>
            <summary>
              {t('筛选', 'Filters')}
              {filterCount > 0 ? `${t('（', '(')}${filterCount}${t('）', ')')}` : ''}
            </summary>
            <div className="filters-row">
              <p className="field">
                <label htmlFor="filter-kind">{t('类型', 'Type')}</label>
                <select
                  id="filter-kind"
                  name="kind"
                  value={query.kind ?? ''}
                  onChange={(event) => {
                    update({ kind: (event.target.value || undefined) as SearchQuery['kind'] });
                  }}
                >
                  <option value="">{t('全部', 'All')}</option>
                  {KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind === 'adapter' ? 'Adapter' : t('原生站点', 'Native site')}
                    </option>
                  ))}
                </select>
              </p>

              <p className="field">
                <label htmlFor="filter-category">{t('分类', 'Category')}</label>
                <select
                  id="filter-category"
                  name="category"
                  value={query.category ?? ''}
                  onChange={(event) => {
                    update({ category: event.target.value || undefined });
                  }}
                >
                  <option value="">{t('全部', 'All')}</option>
                  {CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              </p>

              <p className="field">
                <label htmlFor="filter-status">{t('状态', 'Status')}</label>
                <select
                  id="filter-status"
                  name="status"
                  value={query.status ?? ''}
                  onChange={(event) => {
                    update({ status: (event.target.value || undefined) as SearchQuery['status'] });
                  }}
                >
                  <option value="">{t('默认（可用）', 'Default (active)')}</option>
                  {STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {statusLabel(status)}
                    </option>
                  ))}
                </select>
              </p>

              <p className="field">
                <label htmlFor="filter-domain">{t('域名', 'Domain')}</label>
                <input
                  id="filter-domain"
                  name="domain"
                  type="text"
                  maxLength={253}
                  value={query.domain ?? ''}
                  onChange={(event) => {
                    update({ domain: event.target.value || undefined });
                  }}
                  aria-describedby="filter-domain-hint"
                />
                <span id="filter-domain-hint" className="hint">
                  {t('精确匹配，不包含子域。', 'Exact match only. Subdomains are excluded.')}
                </span>
              </p>
            </div>
          </details>
          {isFiltered ? (
            <p className="filters-actions">
              <button
                type="button"
                className="button button-subtle"
                onClick={() => {
                  applyQuery({ q: '' });
                }}
              >
                {t('清空筛选', 'Clear filters')}
              </button>
            </p>
          ) : null}
        </form>

        {/*
        polite, not assertive: the count changes on every keystroke, and interrupting a
        screen reader that often would make the field unusable.
      */}
        <p className="result-count" role="status" aria-live="polite">
          {statusLabel(status)} {visible.length} / {statusTotal} {t('条', 'entries')}
          {isFiltered ? t('（已筛选）', ' (filtered)') : ''}
        </p>

        {visible.length === 0 ? (
          <p className="empty">
            {isFiltered
              ? t('没有匹配的条目。', 'No matching entries.')
              : t('暂无可用条目。', 'No active entries.')}
          </p>
        ) : (
          <ul className="entry-list">
            {visible.map((entry) => (
              <EntryCard
                key={entry.entryId}
                entry={entry}
                muted={entry.status !== DEFAULT_STATUS}
              />
            ))}
          </ul>
        )}
      </section>
      {historical.length > 0 ? (
        <details className="history" open={statusTotal === 0}>
          <summary>{`${t('已弃用与已下架（', 'Deprecated and withdrawn (')}${historical.length}${t('）', ')')}`}</summary>
          <ul className="entry-list">
            {historical.map((entry) => (
              <EntryCard key={entry.entryId} entry={entry} muted />
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

function EntryCard({ entry, muted }: { readonly entry: SearchableEntry; readonly muted: boolean }) {
  return (
    <li className={muted ? 'entry-card entry-card-muted' : 'entry-card'}>
      <div className="badge-row">
        <h2 className="entry-card-title">
          <a href={entry.detailPath}>{entry.title}</a>
        </h2>

        <span
          className={`badge ${
            entry.kind === 'adapter' ? 'badge-kind-adapter' : 'badge-kind-native'
          }`}
        >
          {entry.kind === 'adapter' ? 'Adapter' : t('原生站点', 'Native site')}
        </span>
        <span className="meta">{entry.category}</span>
        {muted && (
          <span className={`badge badge-status badge-status-${statusClass(entry.status)}`}>
            <span className="status-dot" aria-hidden="true" />
            {statusLabel(entry.status)}
          </span>
        )}
      </div>
      <p className="summary">{entry.summary}</p>
      {entry.domains.length === 0 ? null : (
        <div className="entry-card-domains">
          <p className="domains">
            <span className="domains-label">{t('适用域名：', 'Domains: ')}</span>
            {entry.domains.map((domain, index) => (
              <span className="domain-item" key={domain}>
                {index > 0 ? <span className="domain-sep">{t('、', ', ')}</span> : null}
                <code>{domain}</code>
              </span>
            ))}
          </p>
        </div>
      )}
    </li>
  );
}

/** Mirrors the generator's class mapping so the two renders stay in sync. */
function statusClass(status: string): string {
  switch (status) {
    case 'active':
    case 'deprecated':
    case 'withdrawn':
      return status;
    default:
      return 'other';
  }
}

/** Mirrors the generator's label so the two renders agree. */
function statusLabel(status: string): string {
  switch (status) {
    case 'active':
      return t('可用', 'Active');
    case 'deprecated':
      return t('已弃用', 'Deprecated');
    case 'withdrawn':
      return t('已下架', 'Withdrawn');
    default:
      return status;
  }
}
