import { describe, expect, test } from 'vitest';
import type {
  AdapterEntry,
  AdapterId,
  EntryId,
  Publisher,
  PublisherId,
  Release,
  Version,
} from '../../../packages/catalog/src/index.ts';
import {
  entryDomains,
  entryOrigins,
  entryTools,
  releaseCapabilities,
  releaseHostPatterns,
  releaseOrigins,
  releaseSigning,
  renderAdapterPage,
  renderVersionPage,
} from '../../../packages/generator/src/index.ts';
import type { EntryView } from '../../../packages/generator/src/view.ts';

const PUBLISHER: Publisher = {
  schemaVersion: 1,
  publisherId: 'webmcp-market' as PublisherId,
  displayName: 'WebMCP Market',
  profileUrl: 'https://market.example/publishers/webmcp-market/',
  repositoryUrl: 'https://github.com/example/webmcp-market',
  supportUrl: 'https://market.example/support/',
};

function entry(overrides: Partial<AdapterEntry> = {}): AdapterEntry {
  return {
    schemaVersion: 1,
    entryId: 'jira-dev' as EntryId,
    kind: 'adapter',
    adapterId: 'jira-dev' as AdapterId,
    publisherId: 'webmcp-market' as PublisherId,
    title: 'Jira Developer',
    summary: 'Read-only Jira tools for one enterprise deployment.',
    category: 'developer-tools',
    tags: ['jira'],
    status: 'active',
    statusReason: null,
    recommendedVersion: '2.0.0' as Version,
    usage: [{ title: 'Install', body: 'Install the package.' }],
    supportUrl: 'https://market.example/support/',
    ...overrides,
  };
}

function release(manifest: unknown, overrides: Partial<Release> = {}): Release {
  return {
    schemaVersion: 1,
    adapterId: 'jira-dev' as AdapterId,
    version: '2.0.0' as Version,
    publisherId: 'webmcp-market' as PublisherId,
    sourceRepository: 'https://github.com/example/jira-dev',
    sourceCommit: '0123456789abcdef0123456789abcdef01234567',
    license: 'MIT',
    licenseUrl: 'https://opensource.org/license/mit',
    changelog: 'Schema 2 migration.',
    minAgentTabsetVersion: '0.8.0' as Version,
    verification: [
      {
        testedAt: '2026-12-08T00:00:00.000Z',
        agentTabsetVersion: '0.8.0' as Version,
        chromeVersion: '140.0.7339.207',
        platform: 'macos',
        evidenceUrl: 'https://market.example/evidence/jira-dev',
        notes: 'Unit fixture only.',
      },
    ],
    dataUse: { summary: 'No external destinations.', destinations: [] },
    status: 'published',
    withdrawalReason: null,
    review: {
      reviewerId: 'webmcp-market' as PublisherId,
      reviewedAt: '2026-12-08T00:00:00.000Z',
      evidenceUrl: 'https://market.example/reviews/jira-dev',
    },
    publishedAt: '2026-12-08T00:00:00.000Z',
    packagePath:
      '/packages/jira-dev/2.0.0/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json',
    packageBytes: 1024,
    sourceDigest: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    packageDigest: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    manifest,
    ...overrides,
  };
}

function view(manifest: unknown): EntryView {
  const item = release(manifest);
  return { entry: entry(), publisher: PUBLISHER, recommended: item, latest: item };
}

const V2_MANIFEST = {
  schemaVersion: 2,
  id: 'jira-dev',
  name: 'Jira Developer',
  version: '2.0.0',
  origin: 'https://jira.corp.example:8443',
  entry: 'index.js',
  tools: [
    { name: 'get_current_context', risk: 'READ' },
    { name: 'get_issue', risk: 'READ', pathMatches: '^/browse/[^/]+$' },
  ],
};

const V1_MANIFEST = {
  schemaVersion: 1,
  id: 'jira-dev',
  name: 'Jira Developer',
  version: '2.0.0',
  matches: ['https://jira.corp.example/*'],
  excludeMatches: [],
  entry: 'index.js',
  tools: [{ name: 'get_current_context', risk: 'READ' }],
};

describe('adapter scope view', () => {
  test('shows the exact v2 origin and page scope', () => {
    const entryView = view(V2_MANIFEST);
    expect(entryDomains(entryView)).toEqual(['jira.corp.example']);
    expect(entryOrigins(entryView)).toEqual(['https://jira.corp.example:8443']);
    expect(entryTools(release(V2_MANIFEST))).toEqual([
      { name: 'get_current_context', risk: 'READ' },
      { name: 'get_issue', risk: 'READ', pathMatches: '^/browse/[^/]+$' },
    ]);

    const html = renderAdapterPage(entryView, [release(V2_MANIFEST)], {
      handoff: { kind: 'download-only' },
    });
    expect(html).toContain('https://jira.corp.example:8443');
    expect(html).toContain('^/browse/[^/]+$');
    expect(html).toContain('未声明页面范围');
    expect(html).toContain('正则表达式');
    expect(html).not.toContain('路径模板');
    // The host permission pattern is shown separately from the exact origin, never as
    // the site link target.
    expect(html).toContain('https://jira.corp.example/*');
    expect(html).not.toContain('href="https://jira.corp.example/*"');
  });

  test('renders each declared site as a new-tab link', () => {
    const manifest = {
      ...V2_MANIFEST,
      origin: 'https://jira.corp.example:8443',
    };
    const html = renderAdapterPage(view(manifest), [release(manifest)], {
      handoff: { kind: 'download-only' },
    });

    // The link is the site the package declares, escaped as an attribute value. It opens
    // in a new tab and carries no referrer, matching every other outbound link.
    expect(html).toContain(
      '<a class="site-link" href="https://jira.corp.example:8443" target="_blank" rel="noreferrer noopener" data-site-open data-site-origin="https://jira.corp.example:8443">',
    );
    expect(html).toContain('<code>https://jira.corp.example:8443</code>');
    // The visible hint is the accessible name's explanation; it is not an icon alone.
    expect(html).toContain('在新标签页打开');
  });

  test('marks every v1 match origin for the site action', () => {
    const manifest = {
      ...V1_MANIFEST,
      matches: ['https://jira.corp.example/*', 'https://wiki.corp.example/*'],
    };
    const html = renderAdapterPage(view(manifest), [release(manifest)], {
      handoff: { kind: 'download-only' },
    });

    expect(html.match(/data-site-open/g)).toHaveLength(2);
    expect(html).toContain('href="https://jira.corp.example"');
    expect(html).toContain('href="https://wiki.corp.example"');
    // The v1 pattern itself never becomes the href: only the origin does.
    expect(html).not.toContain('href="https://jira.corp.example/*"');
  });

  test('reads origins from the specific historical release', () => {
    const historical = release(
      { ...V2_MANIFEST, origin: 'https://old-jira.corp.example' },
      { version: '1.0.0' as Version },
    );
    expect(releaseOrigins(historical)).toEqual(['https://old-jira.corp.example']);
    expect(entryOrigins(view(V2_MANIFEST))).toEqual(['https://jira.corp.example:8443']);
  });

  test('escapes a hostile pathMatches instead of injecting markup', () => {
    const hostile = {
      ...V2_MANIFEST,
      tools: [
        {
          name: 'get_current_context',
          risk: 'READ',
          pathMatches: '^/<script>alert(1)</script>$',
        },
      ],
    };
    const html = renderAdapterPage(view(hostile), [release(hostile)], {
      handoff: { kind: 'download-only' },
    });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  test('keeps v1 matches readable without inventing a v2 origin', () => {
    const entryView = view(V1_MANIFEST);
    expect(entryDomains(entryView)).toEqual(['jira.corp.example']);
    expect(entryOrigins(entryView)).toEqual(['https://jira.corp.example']);
    expect(entryTools(release(V1_MANIFEST))).toEqual([
      { name: 'get_current_context', risk: 'READ' },
    ]);

    const html = renderAdapterPage(entryView, [release(V1_MANIFEST)], {
      handoff: { kind: 'download-only' },
    });
    expect(html).toContain('https://jira.corp.example');
    expect(html).not.toContain('https://jira.corp.example:8443');
  });
});

const V3_MANIFEST = {
  schemaVersion: 3,
  id: 'jira-dev',
  name: 'Jira Developer',
  version: '3.0.0',
  origin: 'https://jira.corp.example:8443',
  entry: 'index.js',
  capabilities: {
    domRead: true,
    domWrite: false,
    network: ['https://jira.corp.example:8443'],
    openTabs: false,
    storage: false,
  },
  tools: [
    {
      name: 'get_current_context',
      title: 'Current context',
      description: 'Read the current Jira page context.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', required: ['page'] },
      risk: 'READ',
      annotations: { readOnlyHint: true },
    },
    {
      name: 'get_issue',
      title: 'Get issue',
      description: 'Read one issue.',
      pathMatches: '/browse/:issueKey',
      inputSchema: { type: 'object', properties: { issueKey: { type: 'string' } } },
      outputSchema: { type: 'object' },
      risk: 'READ',
      annotations: { readOnlyHint: true },
    },
  ],
};

function v3Release(overrides: Partial<Release> = {}): Release {
  return release(V3_MANIFEST, { version: '3.0.0' as Version, ...overrides });
}

describe('adapter V3 view', () => {
  test('shows capabilities, path templates, tool metadata and schemas', () => {
    const item = v3Release();
    const entryView: EntryView = {
      entry: entry({ recommendedVersion: '3.0.0' as Version }),
      publisher: PUBLISHER,
      recommended: item,
      latest: item,
    };
    expect(releaseCapabilities(item)).toEqual(V3_MANIFEST.capabilities);
    expect(releaseSigning(item)).toEqual({ signed: false });
    expect(releaseHostPatterns(item)).toEqual(['https://jira.corp.example/*']);
    expect(entryTools(item)).toEqual([
      expect.objectContaining({
        name: 'get_current_context',
        title: 'Current context',
        risk: 'READ',
        annotations: { readOnlyHint: true },
      }),
      expect.objectContaining({
        name: 'get_issue',
        pathMatches: '/browse/:issueKey',
        risk: 'READ',
      }),
    ]);

    const html = renderAdapterPage(entryView, [item], {
      handoff: { kind: 'download-only' },
    });
    expect(html).toContain('/browse/:issueKey');
    expect(html).toContain('Current context');
    expect(html).toContain('Read the current Jira page context.');
    expect(html).toContain('<summary>输入 Schema</summary>');
    expect(html).toContain('<summary>输出 Schema</summary>');
    expect(html).toContain('&quot;issueKey&quot;');
    expect(html).toContain('DOM 读取');
    expect(html).toContain('网络目标起源');
    expect(html).toContain('https://jira.corp.example:8443');
    expect(html).toContain('https://jira.corp.example/*');
    expect(html).toContain('未签名');
    expect(html).toContain('readOnlyHint');
  });

  test('shows signature status and public key for a signed V3 release', () => {
    const signedManifest = {
      ...V3_MANIFEST,
      publisher: { publicKey: 'a'.repeat(64), signature: 'b'.repeat(128) },
    };
    const item = release(signedManifest, { version: '3.0.0' as Version });
    const entryView: EntryView = {
      entry: entry({ recommendedVersion: '3.0.0' as Version }),
      publisher: PUBLISHER,
      recommended: item,
      latest: item,
    };
    expect(releaseSigning(item)).toEqual({ signed: true, publicKey: 'a'.repeat(64) });
    const html = renderAdapterPage(entryView, [item], {
      handoff: { kind: 'download-only' },
    });
    expect(html).toContain('已签名（Ed25519）');
    expect(html).toContain('a'.repeat(64));
    expect(html).not.toContain('未签名');
  });

  test('renders a version comparison covering source, routes, network and tool semantics', () => {
    const previousManifest = {
      ...V3_MANIFEST,
      origin: 'https://old-jira.corp.example:8443',
      capabilities: {
        ...V3_MANIFEST.capabilities,
        network: ['https://old-jira.corp.example:8443'],
        domWrite: false,
      },
      tools: [
        {
          ...V3_MANIFEST.tools[0],
          risk: 'READ',
        },
        {
          ...V3_MANIFEST.tools[1],
          pathMatches: '/projects/:projectKey',
          risk: 'WRITE',
        },
      ],
    };
    const previous = release(previousManifest, { version: '2.0.0' as Version });
    const currentManifest = {
      ...V3_MANIFEST,
      capabilities: { ...V3_MANIFEST.capabilities, domWrite: true },
    };
    const current = release(currentManifest, { version: '3.0.0' as Version });
    const entryView: EntryView = {
      entry: entry({ recommendedVersion: '3.0.0' as Version }),
      publisher: PUBLISHER,
      recommended: current,
      latest: current,
    };
    const html = renderVersionPage(entryView, current, true, 'source text', {
      handoff: { kind: 'download-only' },
      previous,
    });
    expect(html).toContain('与 v2.0.0 的差异');
    expect(html).toContain('该来源的全部页面');
    expect(html).toContain('同一协议和主机');
    expect(html).toContain('<summary>输入 Schema</summary>');
    expect(html).toContain('<summary>输出 Schema</summary>');
    expect(html).toContain('目标来源新增 https://jira.corp.example:8443');
    expect(html).toContain('目标来源移除 https://old-jira.corp.example:8443');
    expect(html).toContain('工具 get_issue 页面范围：/projects/:projectKey → /browse/:issueKey');
    expect(html).toContain('工具 get_issue：风险 WRITE → READ');
    expect(html).toContain('网络目标新增 https://jira.corp.example:8443');
    expect(html).toContain('网络目标移除 https://old-jira.corp.example:8443');
    expect(html).toContain('DOM 写入：否 → 是');
  });
});
