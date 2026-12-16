import { describe, expect, test } from 'vitest';
import * as v from 'valibot';
import { filterEntries } from '../../../apps/web/src/lib/search.ts';
import {
  CatalogIndexSchema,
  SearchEntrySchema,
  type CatalogIndex,
  type SearchEntry,
} from '../../../packages/catalog/src/index.ts';

/**
 * Builds a valid entry through the real schema.
 *
 * Branded ids and versions cannot be produced by a cast, so the fixtures go through the
 * schema — which also means a fixture that drifts from the contract fails here rather
 * than silently testing a shape the index can never contain.
 */
function makeEntry(input: Record<string, unknown>): SearchEntry {
  return v.parse(SearchEntrySchema, input);
}

/**
 * The two native WebMCP tools read the catalog index and filter it with the same pure
 * functions the page uses. These tests exercise that logic directly: the browser-level
 * behaviour (registration, `executeTool`) is covered by the Chrome 155 test, because
 * `document.modelContext` does not exist in Node.
 */

const ADAPTER_DETAIL = {
  recommendedVersion: '1.0.0',
  tools: [
    { name: 'trending_repositories', risk: 'READ' },
    { name: 'search_repositories', risk: 'READ' },
  ],
  usage: [{ title: '步骤', body: '正文' }],
  supportUrl: 'https://support.invalid/issues',
  license: 'MIT',
  sourceRepository: 'https://code.invalid/adapters',
  packageBytes: 11170,
  dataUseSummary: '只访问 github.com。',
  entryUrl: null,
  capabilities: null,
  loginRequired: null,
  verification: null,
  statusReason: null,
};

function entry(overrides: Record<string, unknown> = {}): SearchEntry {
  const base = {
    entryId: 'github-search',
    kind: 'adapter' as const,
    title: 'GitHub Trending & Search',
    summary: '查询 GitHub trending 与搜索仓库。',
    category: 'developer-tools',
    tags: [] as string[],
    domains: ['github.com'],
    status: 'active',
    detailPath: '/adapters/github-search/',
    detail: ADAPTER_DETAIL,
  };
  return makeEntry({ ...base, ...overrides });
}

const nativeEntry = entry({
  entryId: 'webmcp-market',
  kind: 'native',
  title: 'WebMCP Market 目录',
  // Its own summary: inheriting the adapter's would make this entry match
  // adapter-specific terms, which is exactly the confusion these tests check for.
  summary: '本站自身是一个原生 WebMCP 站点，提供只读的目录检索工具。',
  domains: ['marketplace.test'],
  detailPath: '/sites/webmcp-market/',
  detail: {
    ...ADAPTER_DETAIL,
    recommendedVersion: null,
    tools: [],
    license: null,
    sourceRepository: null,
    packageBytes: null,
    dataUseSummary: null,
    entryUrl: 'https://marketplace.test/',
    capabilities: '两个只读工具。',
    loginRequired: false,
    verification: {
      testedAt: '2026-09-29T07:40:00.000Z',
      agentTabsetVersion: '0.7.0',
      chromeVersion: '155.0.8054.0',
      platform: 'macos',
      evidenceUrl: 'https://evidence.invalid/native',
    },
  },
});

const catalogue: SearchEntry[] = [entry(), nativeEntry];

const search = (query: { q?: string } & Record<string, unknown>) =>
  filterEntries(catalogue, {
    q: query['q'] ?? '',
    kind: query['kind'] as 'adapter' | 'native' | undefined,
    category: query['category'] as string | undefined,
    status: query['status'] as 'active' | undefined,
    domain: query['domain'] as string | undefined,
  });

describe('search tool behaviour', () => {
  test('an empty query returns everything, not nothing', () => {
    // The tool documents "empty returns everything that matches the filters"; returning an
    // empty list for an empty query would make the tool useless as a browse entry point.
    expect(search({})).toHaveLength(2);
  });

  test('matches on title and summary text', () => {
    expect(search({ q: 'github' }).map((e) => e.entryId)).toEqual(['github-search']);
    expect(search({ q: 'trending' }).map((e) => e.entryId)).toEqual(['github-search']);
  });

  test('matches on domain', () => {
    expect(search({ q: 'marketplace.test' }).map((e) => e.entryId)).toEqual(['webmcp-market']);
  });

  test('filters by kind', () => {
    expect(search({ kind: 'adapter' }).map((e) => e.entryId)).toEqual(['github-search']);
    expect(search({ kind: 'native' }).map((e) => e.entryId)).toEqual(['webmcp-market']);
  });

  test('filters by domain exactly, excluding subdomains', () => {
    expect(search({ domain: 'github.com' })).toHaveLength(1);
    expect(search({ domain: 'api.github.com' })).toHaveLength(0);
  });

  test('combines a query with filters', () => {
    expect(search({ q: 'github', kind: 'adapter' })).toHaveLength(1);
    expect(search({ q: 'github', kind: 'native' })).toHaveLength(0);
  });

  test('an unmatched query returns an empty list rather than an error', () => {
    expect(search({ q: 'no-such-entry-anywhere' })).toEqual([]);
  });

  test('is case and width insensitive', () => {
    expect(search({ q: 'GITHUB' })).toHaveLength(1);
    expect(search({ q: 'ＧＩＴＨＵＢ' })).toHaveLength(1);
  });
});

describe('detail tool data availability', () => {
  test('an adapter detail carries tools, license, size and data use', () => {
    const detail = entry().detail;
    expect(detail.tools.map((tool) => tool.name)).toEqual([
      'trending_repositories',
      'search_repositories',
    ]);
    expect(detail.tools.every((tool) => tool.risk === 'READ')).toBe(true);
    expect(detail.license).toBe('MIT');
    expect(detail.packageBytes).toBe(11170);
    expect(detail.dataUseSummary).not.toBeNull();
  });

  test('a native detail carries the visit url, capabilities and verification', () => {
    const detail = nativeEntry.detail;
    expect(detail.entryUrl).toBe('https://marketplace.test/');
    expect(detail.capabilities).not.toBeNull();
    expect(detail.verification?.chromeVersion).toBe('155.0.8054.0');
    // A native entry has no package, so these must be null rather than absent: the tool
    // returns a stable shape and the caller can rely on the field existing.
    expect(detail.packageBytes).toBeNull();
    expect(detail.license).toBeNull();
    expect(detail.recommendedVersion).toBeNull();
  });

  test('every entry has a detailPath the tool can hand back', () => {
    for (const item of catalogue) {
      expect(item.detailPath).toMatch(/^\/(adapters|sites)\/[^/]+\/$/);
    }
  });
});

describe('the index carries no private material', () => {
  const index: CatalogIndex = v.parse(CatalogIndexSchema, { schemaVersion: 1, entries: catalogue });
  const raw = JSON.stringify(index);

  test('no adapter source, package bytes or digests', () => {
    // The index is public and cacheable; source text and digests belong to the detail page
    // and the review flow, not here.
    expect(raw).not.toContain('registerTool');
    expect(raw).not.toContain('inputSchema');
    expect(raw).not.toContain('sourceDigest');
    expect(raw).not.toContain('packageDigest');
  });

  test('no review or submission metadata', () => {
    for (const field of ['reviewerId', 'reviewedAt', 'sourceCommit', 'changelog']) {
      expect(raw, field).not.toContain(field);
    }
  });

  test('no entry lists a tool name without a risk', () => {
    // A tool shown without its risk would understate what the package may do.
    for (const item of index.entries) {
      for (const tool of item.detail.tools) {
        expect(['READ', 'WRITE', 'CONSEQUENTIAL'], tool.name).toContain(tool.risk);
      }
    }
  });
});
