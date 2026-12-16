import { t, englishPath, localizedPath } from './i18n.ts';
import { escapeHtml, serializeJsonScript } from './html.ts';

/**
 * The page shell.
 *
 * Every route is a complete HTML document, generated at build time. That is what makes
 * the catalog readable with JavaScript disabled: the entries, versions and download links
 * are in the markup, not produced by a client-side render.
 */

export interface PageMeta {
  readonly title: string;
  readonly description: string;
  /** Canonical path, always ending in `/` (or a file name for 404). */
  readonly path: string;
}

export interface LayoutOptions {
  readonly meta: PageMeta;
  readonly siteOrigin: string | null;
  readonly assetTags: string;
  /** Rendered page body. Already escaped by the caller's builders. */
  readonly body: string;
  /** Structured data for islands, embedded as a non-executing JSON block. */
  readonly bootstrap?: unknown;
  /** Set on the 404 page so it is never indexed as real content. */
  readonly noIndex?: boolean;
}

/** Site navigation. Kept static so every page offers the same routes. */
function navItems(): readonly { readonly href: string; readonly label: string }[] {
  return [
    { href: '/', label: t('目录', 'Catalog') },
    { href: '/guides/get-started/', label: t('入门', 'Get started') },
    { href: '/guides/publish/', label: t('投稿', 'Contribute') },
  ];
}
function footerItems() {
  return [
    { href: '/guides/troubleshooting/', label: t('故障排查', 'Troubleshooting') },
    { href: '/privacy/', label: t('隐私', 'Privacy') },
  ];
}

function renderNav(currentPath: string): string {
  const items = navItems()
    .map((item) => {
      // aria-current is what conveys "you are here"; a colour change alone would not.
      const current = item.href === currentPath ? ' aria-current="page"' : '';
      return `<li><a href="${escapeHtml(localizedPath(item.href))}"${current}>${escapeHtml(item.label)}</a></li>`;
    })
    .join('\n            ');
  return `<ul class="nav">
            ${items}
            <li><a href="${escapeHtml(t(englishPath(currentPath), currentPath))}" lang="${t('en', 'zh-CN')}" hreflang="${t('en', 'zh-CN')}">${t('English', '中文')}</a></li>
          </ul>`;
}

function renderFooterLinks(): string {
  const items = footerItems()
    .map((item) => {
      const label = item.href === '/privacy/' ? t('隐私与日志', 'Privacy and logs') : item.label;
      return `<li><a href="${escapeHtml(localizedPath(item.href))}">${escapeHtml(label)}</a></li>`;
    })
    .join('\n            ');
  return `<ul class="footer-links">
            ${items}
          </ul>`;
}

export function renderPage(options: LayoutOptions): string {
  const { meta } = options;
  const canonical =
    options.siteOrigin === null
      ? ''
      : `\n    <link rel="canonical" href="${escapeHtml(
          new URL(localizedPath(meta.path), options.siteOrigin).href,
        )}">`;
  const robots = options.noIndex === true ? '\n    <meta name="robots" content="noindex">' : '';

  // A JSON script block, not an executable inline script: `script-src 'self'` would block
  // the latter, and relaxing the CSP to inject data would be the wrong trade.
  const bootstrap =
    options.bootstrap === undefined
      ? ''
      : `\n    <script type="application/json" id="market-bootstrap">${serializeJsonScript(
          options.bootstrap,
        )}</script>`;

  return `<!doctype html>
<html lang="${t('zh-CN', 'en')}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(meta.title)}</title>
    <meta name="description" content="${escapeHtml(meta.description)}">${robots}${canonical}
    ${options.assetTags}
  </head>
  <body>
    <a class="skip-link" href="#main">${t('跳到主要内容', 'Skip to content')}</a>
    <header class="site-header">
      <div class="site-header-inner">
        <p class="site-title">
          <a href="${localizedPath(`/`)}" class="brand-link"><span class="brand-mark" aria-hidden="true"></span>WebMCP Market</a>
        </p>
        <nav aria-label="${t('主导航', 'Main navigation')}">
          ${renderNav(meta.path)}
        </nav>
      </div>
    </header>
    <main id="main">
${options.body}
    </main>
    <footer class="site-footer">
      <div class="site-footer-inner">
        <div class="footer-bar">
          <p class="footer-brand">WebMCP Market</p>
          ${renderFooterLinks()}
        </div>
      </div>
    </footer>${bootstrap}
  </body>
</html>
`;
}

/**
 * A generic error page.
 *
 * Explicitly navigational: a missing entry or version says so and offers a way back,
 * rather than silently showing the newest version, which would misrepresent what was
 * requested.
 */
export function renderNotFound(
  assetTags: string,
  siteOrigin: string | null,
  detail: string,
): string {
  return renderPage({
    meta: {
      title: t('未找到 — WebMCP Market', 'Not found — WebMCP Market'),
      description: t('请求的条目或版本不存在。', 'The requested entry or version does not exist.'),
      path: '/404.html',
    },
    siteOrigin,
    assetTags,
    noIndex: true,
    body: `      <section class="page-hero page-hero-home">
        <div class="page-hero-inner">
          <p class="eyebrow">404</p>
          <h1>${t('未找到', 'Not found')}</h1>
          <p class="lede">${escapeHtml(detail)}</p>
        </div>
      </section>
      <div class="page-body">
        <section class="surface-card not-found-card">
          <p>${t('本站不会用「最新版本」替代不存在的版本，以免误导。请返回目录重新选择。', 'We never substitute a newer release for a missing version. Return to the catalog to choose another.')}</p>
          <div class="actions">
            <a class="button primary" href="${localizedPath(`/`)}">${t('返回目录', 'Back to catalog')}</a>
          </div>
        </section>
      </div>`,
  });
}
