import { t, localizedPath } from '../i18n.ts';
import { escapeHtml } from '../html.ts';
import {
  definition,
  externalLink,
  kindBadge,
  statusBadge,
  statusLabel,
  type EntryView,
} from '../view.ts';

/**
 * Native WebMCP site page.
 *
 * A native entry describes a site that speaks the protocol itself. There is no package to
 * install, so this page offers a visit link and an explanation — and no install action of
 * any kind. Rendering an install button here would misrepresent what the listing means.
 */
export function renderNativePage(view: EntryView): string {
  const { entry } = view;
  if (entry.kind !== 'native') throw new Error('renderNativePage requires a native entry');

  const verification = entry.verification;

  const noticeClass = entry.status === 'withdrawn' ? 'notice notice-danger' : 'notice';
  const statusNotice =
    entry.status === 'active'
      ? ''
      : `\n          <p class="${noticeClass}">
            <strong>${escapeHtml(statusLabel(entry.status))}${t('。', '.')}</strong>
            ${entry.statusReason === null ? '' : escapeHtml(entry.statusReason)}
          </p>`;

  // Null evidence means the catalog lists the site without any claim that the site itself
  // endorses the entry. Saying so is the point: it is the difference between a directory
  // listing and an official listing.
  const ownership =
    entry.ownershipEvidenceUrl === null
      ? `            <p class="notice">
              ${t('第三方目录收录：本站未取得站点官方提供的归属证明。这是目录收录，不是站点背书。', 'Third-party listing. The site has provided no official proof of ownership or endorsement.')}
            </p>`
      : `            <p>${t('站点归属证据：', 'Proof of site ownership: ')}${externalLink(entry.ownershipEvidenceUrl, t('查看证据', 'View evidence'), 'inline-cta')}</p>`;

  const usage = entry.usage
    .map(
      (step, index) => `            <li>
              <span class="usage-step-num" aria-hidden="true">${index + 1}</span>
              <div class="usage-step-body">
                <h3>${escapeHtml(step.title)}</h3>
                <p>${escapeHtml(step.body)}</p>
              </div>
            </li>`,
    )
    .join('\n');

  return `      <section class="page-hero">
        <div class="page-hero-inner">
          <nav class="breadcrumb" aria-label="${t('面包屑', 'Breadcrumb')}">
            <a href="${localizedPath(`/`)}">${t('目录', 'Catalog')}</a>
            <span class="breadcrumb-sep" aria-hidden="true">/</span>
            <span>${t('原生站点', 'Native site')}</span>
          </nav>
          <div class="badge-row">
            ${kindBadge('native')}
            <span class="badge">${escapeHtml(entry.category)}</span>
            ${statusBadge(entry.status)}
          </div>
          <h1>${escapeHtml(entry.title)}</h1>
          <p class="lede">${escapeHtml(entry.summary)}</p>${statusNotice}
        </div>
      </section>

      <div class="page-body">
        <div class="surface-stack">
          <section class="surface-card surface-card-spotlight" aria-labelledby="capabilities-heading">
            <h2 id="capabilities-heading">${t('站点能力', 'Site capabilities')}</h2>
            <p>${escapeHtml(entry.capabilities)}</p>
            <p class="meta">${entry.domains.map((domain) => `<code>${escapeHtml(domain)}</code>`).join(t('、', ', '))} · ${entry.loginRequired ? t('需要登录', 'Login required') : t('无需登录', 'No login required')}</p>
            <div class="actions">${externalLink(entry.entryUrl, t('访问网站', 'Visit site'), 'button primary')}</div>
            <p class="meta">${t('无需安装。仅拥有该页面的 Task 可调用工具，实际能力可能随站点更新而变化。', 'No installation required. Only the Task that owns this page can call its tools. Capabilities may change as the site evolves.')}</p>
          </section>

          <section class="surface-card" aria-labelledby="verification-heading">
            <h2 id="verification-heading">${t('验证记录', 'Verification')}</h2>
            <dl class="facts">
              ${definition(t('测试时间', 'Tested'), escapeHtml(verification.testedAt))}
              ${definition(t('AgentTabset 版本', 'AgentTabset version'), `<code>${escapeHtml(verification.agentTabsetVersion)}</code>`)}
              ${definition(t('平台', 'Platform'), escapeHtml(verification.platform))}
              ${definition(t('Chrome 版本', 'Chrome version'), escapeHtml(verification.chromeVersion))}
              ${definition(t('证据', 'Evidence'), externalLink(verification.evidenceUrl, t('查看证据', 'View evidence'), 'inline-cta'))}
            </dl>
            <p class="verification-notes">${escapeHtml(verification.notes)}</p>
            <p class="meta">${t('一条记录只代表它所描述的运行环境，不能外推到其他平台。', 'This record covers only the environment tested.')}</p>
${ownership}
          </section>

          <section class="surface-card" aria-labelledby="usage-heading">
            <h2 id="usage-heading">${t('使用指引', 'Instructions')}</h2>
            <ol class="usage">
${usage}
            </ol>
            <p><a href="${localizedPath(`/guides/get-started/#native-revoke`)}">${t('如何撤销站点授权', 'How to revoke site access')}</a></p>
          </section>
        </div>
      </div>`;
}
