import * as v from 'valibot';
import { describe, expect, test } from 'vitest';
import { EntryIdSchema } from '../../../packages/catalog/src/index.ts';
import {
  renderHome,
  renderLocalAdapterPage,
  type HomeEntry,
} from '../../../packages/generator/src/index.ts';

const MANIFEST = {
  schemaVersion: 2,
  id: 'demo-local',
  name: 'Demo Local',
  version: '1.0.0',
  origin: 'https://demo.example',
  entry: 'index.js',
  tools: [{ name: 'read_title', risk: 'READ', pathMatches: '^/items/[^/]+$' }],
};

describe('local adapter preview', () => {
  test('renders an explicitly unreviewed page with tools and a download', () => {
    const html = renderLocalAdapterPage(
      {
        adapterId: 'demo-local',
        name: 'Demo Local',
        version: '1.0.0',
        origin: 'https://demo.example',
        packagePath: '/packages/demo-local/1.0.0/abc.json',
        packageDigest: 'a'.repeat(64),
        manifest: MANIFEST,
      },
      { kind: 'download-only' },
    );

    expect(html).toContain('Demo Local');
    expect(html).toContain('本地构建的 Adapter · v1.0.0');
    expect(html).toContain('https://demo.example');
    expect(html).toContain('未经审核');
    expect(html).toContain('read_title');
    expect(html).toContain('href="/packages/demo-local/1.0.0/abc.json"');
    expect(html).toContain('href="https://demo.example"');
    expect(html).toContain('data-site-open');
    expect(html).toContain('data-site-origin="https://demo.example"');
    // A local preview has no release record and must not imply one.
    expect(html).not.toContain('验证记录');
    expect(html).not.toContain('查看证据');
  });

  test('omits filters and duplicate messages for an empty catalog', () => {
    const html = renderHome([]);
    expect(html).toContain('暂无已审核条目');
    expect(html).not.toContain('catalog-filters');
    expect(html).not.toContain('没有匹配');
  });

  test('adds local entries to the home catalog list', () => {
    const local: HomeEntry = {
      entryId: v.parse(EntryIdSchema, 'demo-local'),
      kind: 'adapter',
      title: 'Demo Local',
      summary: '本地构建的 Adapter，未经审核，仅用于本机测试。',
      category: 'other',
      tags: [],
      domains: ['demo.example'],
      status: 'active',
      detailPath: '/adapters/demo-local/',
    };

    const html = renderHome([], [local]);
    expect(html).toContain('Demo Local');
    expect(html).toContain('/adapters/demo-local/');
    expect(html).not.toContain('目录目前为空');
    expect(html).not.toContain('暂无已审核条目');
    const historical = renderHome([], [{ ...local, status: 'deprecated' }]);
    expect(historical).toContain('暂无可用条目');
    expect(historical).toContain('<details class="history" open>');
  });
});
