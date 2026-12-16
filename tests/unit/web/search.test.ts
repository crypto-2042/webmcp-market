import { describe, expect, test } from 'vitest';
import {
  filterEntries,
  sortEntries,
  type SearchableEntry,
} from '../../../apps/web/src/lib/search.ts';
import { parseQuery, serializeQuery, queryHref } from '../../../apps/web/src/lib/query.ts';

function entry(overrides: Partial<SearchableEntry> = {}): SearchableEntry {
  return {
    entryId: 'fixture-reader',
    kind: 'adapter',
    title: 'Fixture Reader',
    summary: '读取确定性测试页面的标题。',
    category: 'developer-tools',
    tags: [],
    domains: ['example.test'],
    status: 'active',
    detailPath: '/adapters/fixture-reader/',
    ...overrides,
  };
}

const ids = (entries: readonly SearchableEntry[]) => entries.map((e) => e.entryId);

describe('filterEntries', () => {
  test('returns everything for an empty query', () => {
    const entries = [entry({ entryId: 'a' }), entry({ entryId: 'b' })];
    expect(ids(filterEntries(entries, { q: '' }))).toHaveLength(2);
  });

  test('matches title, summary, tags and domains', () => {
    const entries = [
      entry({ entryId: 'by-title', title: 'Alpha', summary: 'x', domains: ['x.test'] }),
      entry({
        entryId: 'by-summary',
        title: 'Beta',
        summary: 'contains alpha',
        domains: ['x.test'],
      }),
      entry({
        entryId: 'by-tag',
        title: 'Gamma',
        summary: 'x',
        tags: ['alpha'],
        domains: ['x.test'],
      }),
      entry({ entryId: 'by-domain', title: 'Delta', summary: 'x', domains: ['alpha.test'] }),
      entry({ entryId: 'no-match', title: 'Epsilon', summary: 'x', domains: ['x.test'] }),
    ];
    // Sorted by title, which is Alpha/Beta/Gamma/Delta rather than the entry ids.
    // Sorted by title: Alpha, Beta, Delta, Gamma.
    expect(ids(filterEntries(entries, { q: 'alpha' }))).toEqual([
      'by-title',
      'by-summary',
      'by-domain',
      'by-tag',
    ]);
  });

  test('requires every term to match, in any field', () => {
    const entries = [
      entry({ entryId: 'both', title: 'alpha beta', summary: 'x' }),
      entry({ entryId: 'one', title: 'alpha only', summary: 'x' }),
    ];
    expect(ids(filterEntries(entries, { q: 'alpha beta' }))).toEqual(['both']);
  });

  test('normalizes case and full-width characters', () => {
    const entries = [entry({ entryId: 'a', title: 'Alpha' })];
    expect(ids(filterEntries(entries, { q: 'ALPHA' }))).toEqual(['a']);
    // Full-width Latin normalizes to the ASCII spelling under NFKC.
    expect(ids(filterEntries(entries, { q: 'ＡＬＰＨＡ' }))).toEqual(['a']);
  });

  test('matches domains exactly and does not include subdomains', () => {
    const entries = [
      entry({ entryId: 'root', domains: ['example.test'] }),
      entry({ entryId: 'sub', domains: ['sub.example.test'] }),
    ];
    expect(ids(filterEntries(entries, { q: '', domain: 'example.test' }))).toEqual(['root']);
    expect(ids(filterEntries(entries, { q: '', domain: 'sub.example.test' }))).toEqual(['sub']);
  });

  test('combines conditions with AND', () => {
    const entries = [
      entry({ entryId: 'match', kind: 'adapter', category: 'data', status: 'active' }),
      entry({ entryId: 'wrong-kind', kind: 'native', category: 'data', status: 'active' }),
      entry({ entryId: 'wrong-cat', kind: 'adapter', category: 'other', status: 'active' }),
      entry({ entryId: 'wrong-status', kind: 'adapter', category: 'data', status: 'deprecated' }),
    ];
    expect(
      ids(filterEntries(entries, { q: '', kind: 'adapter', category: 'data', status: 'active' })),
    ).toEqual(['match']);
  });

  test('returns an empty list rather than throwing when nothing matches', () => {
    expect(filterEntries([entry()], { q: 'zzzz-no-match' })).toEqual([]);
  });
});

describe('sortEntries', () => {
  test('orders by title then by entry id', () => {
    const entries = [
      entry({ entryId: 'z', title: 'Same' }),
      entry({ entryId: 'a', title: 'Same' }),
      entry({ entryId: 'm', title: 'Alpha' }),
    ];
    expect(ids(sortEntries(entries))).toEqual(['m', 'a', 'z']);
  });

  test('does not mutate its input', () => {
    const entries = [entry({ entryId: 'b', title: 'B' }), entry({ entryId: 'a', title: 'A' })];
    sortEntries(entries);
    expect(ids(entries)).toEqual(['b', 'a']);
  });

  test('is deterministic across runs', () => {
    const entries = [
      entry({ entryId: 'c', title: 'C' }),
      entry({ entryId: 'a', title: 'A' }),
      entry({ entryId: 'b', title: 'B' }),
    ];
    expect(ids(sortEntries(entries))).toEqual(ids(sortEntries(entries)));
  });
});

describe('parseQuery', () => {
  const params = (pairs: Record<string, string>) => new URLSearchParams(pairs);

  test('reads valid values', () => {
    const { query, hadInvalidValue } = parseQuery(
      params({ q: 'alpha', kind: 'adapter', category: 'data', status: 'active', domain: 'x.test' }),
    );
    expect(query).toEqual({
      q: 'alpha',
      kind: 'adapter',
      category: 'data',
      status: 'active',
      domain: 'x.test',
    });
    expect(hadInvalidValue).toBe(false);
  });

  test('ignores invalid values and reports that it did', () => {
    const { query, hadInvalidValue } = parseQuery(
      params({ kind: 'plugin', category: 'nope', status: 'maybe' }),
    );
    expect(query.kind).toBeUndefined();
    expect(query.category).toBeUndefined();
    expect(query.status).toBeUndefined();
    expect(hadInvalidValue).toBe(true);
  });

  test('ignores an over-long q rather than truncating it', () => {
    const { query, hadInvalidValue } = parseQuery(params({ q: 'a'.repeat(201) }));
    expect(query.q).toBe('');
    expect(hadInvalidValue).toBe(true);
  });

  test('accepts q at the length boundary', () => {
    const { query, hadInvalidValue } = parseQuery(params({ q: 'a'.repeat(200) }));
    expect(query.q).toBe('a'.repeat(200));
    expect(hadInvalidValue).toBe(false);
  });

  test('treats an empty value as absent', () => {
    const { query, hadInvalidValue } = parseQuery(params({ q: '', kind: '' }));
    expect(query.q).toBe('');
    expect(query.kind).toBeUndefined();
    expect(hadInvalidValue).toBe(false);
  });

  test('ignores unknown parameters entirely', () => {
    const { query, hadInvalidValue } = parseQuery(params({ evil: '<script>', q: 'ok' }));
    expect(query.q).toBe('ok');
    expect(hadInvalidValue).toBe(false);
  });
});

describe('serializeQuery', () => {
  test('writes parameters in a fixed order', () => {
    const search = serializeQuery({
      q: 'a',
      domain: 'x.test',
      status: 'active',
      category: 'data',
      kind: 'adapter',
    });
    expect(search).toBe('q=a&kind=adapter&category=data&status=active&domain=x.test');
  });

  test('omits empty values', () => {
    expect(serializeQuery({ q: '' })).toBe('');
  });

  test('round-trips through parse', () => {
    const original = { q: 'alpha beta', kind: 'native' as const, domain: 'x.test' };
    const { query } = parseQuery(new URLSearchParams(serializeQuery(original)));
    expect(query).toEqual({ ...original, category: undefined, status: undefined });
  });

  test('queryHref returns a bare path when nothing is selected', () => {
    expect(queryHref('/adapters/fixture-reader/', { q: '' })).toBe('/adapters/fixture-reader/');
  });

  test('queryHref appends the serialized query otherwise', () => {
    expect(queryHref('/', { q: 'alpha' })).toBe('/?q=alpha');
  });
});
