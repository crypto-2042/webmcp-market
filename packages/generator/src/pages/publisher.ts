import { t, localizedPath } from '../i18n.ts';
import type { CatalogEntry, Publisher } from '@webmcp-market/catalog';
import { escapeHtml } from '../html.ts';
import { definition, externalLink, kindBadge, statusBadge } from '../view.ts';

/**
 * Publisher page.
 *
 * Shows the publicly listed publisher information and the entries attributed to them.
 * Publication rights come from a protected ownership file rather than from this page, so
 * nothing here grants or implies authority.
 */
export function renderPublisherPage(
  publisher: Publisher,
  entries: readonly CatalogEntry[],
): string {
  const list =
    entries.length === 0
      ? t(
          '          <p class="empty">该维护者目前没有列出的条目。</p>',
          '          <p class="empty">This maintainer has no listed entries.</p>',
        )
      : `          <ul class="entry-list">
${entries
  .map((entry) => {
    const href =
      entry.kind === 'adapter' ? `/adapters/${entry.entryId}/` : `/sites/${entry.entryId}/`;
    return `            <li class="entry-card">
              <div class="badge-row">
                ${kindBadge(entry.kind)}
                ${statusBadge(entry.status)}
              </div>
              <h3 class="entry-card-title"><a href="${escapeHtml(localizedPath(href))}">${escapeHtml(entry.title)}</a></h3>
              <p class="summary">${escapeHtml(entry.summary)}</p>
            </li>`;
  })
  .join('\n')}
          </ul>`;

  return `      <section class="page-hero">
        <div class="page-hero-inner">
          <nav class="breadcrumb" aria-label="${t('面包屑', 'Breadcrumb')}">
            <a href="${localizedPath(`/`)}">${t('目录', 'Catalog')}</a>
            <span class="breadcrumb-sep" aria-hidden="true">/</span>
            <span>${t('维护者', 'Maintainer')}</span>
          </nav>
          <div class="badge-row">
            <span class="badge">${t('维护者', 'Maintainer')}</span>
            <span class="badge"><code>${escapeHtml(publisher.publisherId)}</code></span>
          </div>
          <h1>${escapeHtml(publisher.displayName)}</h1>
        </div>
      </section>

      <div class="page-body">
        <div class="surface-stack">
          <section class="catalog-section" aria-labelledby="entries-heading">
            <div class="section-header">
              <h2 id="entries-heading">${t('该维护者的条目', 'Entries by this maintainer')}</h2>
            </div>
${list}
          </section>

          <section class="surface-card" aria-labelledby="contact-heading">
            <h2 id="contact-heading">${t('公开信息', 'Public information')}</h2>
            <dl class="facts">
              ${definition(t('主页', 'Homepage'), externalLink(publisher.profileUrl, publisher.profileUrl))}
              ${definition(t('代码仓库', 'Repository'), externalLink(publisher.repositoryUrl, publisher.repositoryUrl))}
              ${definition(t('支持渠道', 'Support'), externalLink(publisher.supportUrl, publisher.supportUrl))}
            </dl>
          </section>

          <p class="meta">${t('发布权由归属配置确定，转让须核实双方身份并经维护者批准。', 'Publication rights follow the ownership file. Transfers require identity checks for both parties and maintainer approval. ')}<a href="${localizedPath(`/guides/publish/`)}">${t('投稿指南', 'Submission guide')}</a></p>
        </div>
      </div>`;
}
