import { describe, expect, test } from 'vitest';
import * as v from 'valibot';
import {
  DateTimeSchema,
  DomainSchema,
  EntryIdSchema,
  HttpsUrlSchema,
  LongTextSchema,
  PublisherIdSchema,
  ShortTextSchema,
  SiteOriginSchema,
  SummarySchema,
  VersionSchema,
  compareVersions,
} from '../../../packages/catalog/src/index.ts';

const ok = <T>(schema: v.BaseSchema<unknown, T, v.BaseIssue<unknown>>, value: unknown) =>
  v.safeParse(schema, value).success;

describe('ids', () => {
  test('accepts the adapter id grammar', () => {
    for (const id of ['a', 'ab', 'a-b', 'fixture-reader', 'x1-y2-z3']) {
      expect(ok(EntryIdSchema, id), id).toBe(true);
    }
  });

  test('rejects ids outside the grammar', () => {
    for (const id of ['', 'A', '1a', '-a', 'a-', 'a--b', 'a b', 'a_b', 'a.b']) {
      expect(ok(EntryIdSchema, id), JSON.stringify(id)).toBe(false);
    }
  });

  test('rejects ids longer than 100 characters', () => {
    expect(ok(EntryIdSchema, 'a'.repeat(100))).toBe(true);
    expect(ok(EntryIdSchema, 'a'.repeat(101))).toBe(false);
  });

  test('rejects surrounding whitespace', () => {
    expect(ok(EntryIdSchema, ' fixture-reader')).toBe(false);
    expect(ok(EntryIdSchema, 'fixture-reader ')).toBe(false);
  });
});

describe('versions', () => {
  test('accepts numeric three-part versions', () => {
    for (const version of ['0.0.0', '1.0.0', '0.7.0', '10.20.30']) {
      expect(ok(VersionSchema, version), version).toBe(true);
    }
  });

  test('rejects leading zeroes and non-numeric parts', () => {
    for (const version of [
      '01.0.0',
      '1.01.0',
      '1.0.01',
      '1.0',
      '1.0.0.0',
      'v1.0.0',
      '1.0.0-beta',
    ]) {
      expect(ok(VersionSchema, version), version).toBe(false);
    }
  });

  test('orders numerically, not lexicographically', () => {
    expect(compareVersions('10.0.0', '9.0.0')).toBe(1);
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1);
    expect(compareVersions('1.0.10', '1.0.9')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9.0', '1.0.0')).toBe(-1);
  });

  test('compares components beyond the safe integer range exactly', () => {
    // Both exceed Number.MAX_SAFE_INTEGER; a Number-based comparison would collapse
    // them to the same value.
    const a = '9007199254740993.0.0';
    const b = '9007199254740992.0.0';
    expect(ok(VersionSchema, a)).toBe(true);
    expect(compareVersions(a, b)).toBe(1);
  });
});

describe('datetime', () => {
  test('accepts a real UTC instant', () => {
    expect(ok(DateTimeSchema, '2026-09-28T10:00:00.000Z')).toBe(true);
  });

  test('rejects a calendar date that does not exist', () => {
    // JavaScript normalizes this to March 2nd, so only a round-trip comparison catches it.
    expect(ok(DateTimeSchema, '2026-02-30T00:00:00.000Z')).toBe(false);
    expect(ok(DateTimeSchema, '2026-13-01T00:00:00.000Z')).toBe(false);
  });

  test('rejects a non-millisecond or non-UTC form', () => {
    expect(ok(DateTimeSchema, '2026-09-28T10:00:00Z')).toBe(false);
    expect(ok(DateTimeSchema, '2026-09-28T10:00:00.000+08:00')).toBe(false);
    expect(ok(DateTimeSchema, '2026-09-28')).toBe(false);
  });
});

describe('text', () => {
  test('rejects empty and whitespace-only values', () => {
    expect(ok(ShortTextSchema, '')).toBe(false);
    expect(ok(ShortTextSchema, '   ')).toBe(false);
  });

  test('enforces the length boundaries', () => {
    expect(ok(ShortTextSchema, 'a'.repeat(200))).toBe(true);
    expect(ok(ShortTextSchema, 'a'.repeat(201))).toBe(false);
    expect(ok(SummarySchema, 'a'.repeat(500))).toBe(true);
    expect(ok(SummarySchema, 'a'.repeat(501))).toBe(false);
    expect(ok(LongTextSchema, 'a'.repeat(8192))).toBe(true);
    expect(ok(LongTextSchema, 'a'.repeat(8193))).toBe(false);
  });

  test('rejects control characters rather than stripping them', () => {
    expect(ok(ShortTextSchema, 'a\u0000b')).toBe(false);
    expect(ok(ShortTextSchema, 'a\u001fb')).toBe(false);
    expect(ok(ShortTextSchema, 'a\u007fb')).toBe(false);
    // A newline is legitimate in long text.
    expect(ok(LongTextSchema, 'line one\nline two')).toBe(true);
  });
});

describe('https urls', () => {
  test('accepts a canonical https url', () => {
    expect(ok(HttpsUrlSchema, 'https://example.test/support')).toBe(true);
  });

  test('rejects non-https and non-canonical forms', () => {
    for (const url of [
      'invalid',
      'http://example.test/',
      'ftp://example.test/',
      // A bare origin re-serializes to `https://example.test/`, so this is not canonical.
      'https://example.test',
      // Uppercase host re-serializes to a lowercase one.
      'https://EXAMPLE.test/x',
      // An explicit default port is dropped on re-serialization.
      'https://example.test:443/x',
      // Credentials are never acceptable in a published link.
      'https://user:pass@example.test/x',
    ]) {
      expect(ok(HttpsUrlSchema, url), url).toBe(false);
    }
  });

  test('rejects credentials even when otherwise canonical', () => {
    expect(ok(HttpsUrlSchema, 'https://user@example.test/path')).toBe(false);
  });
});

describe('site origins', () => {
  test('accepts canonical http and https origins', () => {
    for (const origin of [
      'https://market.example/',
      'http://market.example/',
      'http://127.0.0.1:4173/',
      'http://localhost/',
    ]) {
      expect(ok(SiteOriginSchema, origin), origin).toBe(true);
    }
  });

  test('rejects paths, non-origin forms and non-http schemes', () => {
    for (const origin of [
      'http://127.0.0.1:4173',
      'http://127.0.0.1:4173/market',
      'http://127.0.0.1:4173/?x=1',
      'http://127.0.0.1:4173/#x',
      'ftp://market.example/',
      '//market.example/',
      'http://user:pass@market.example/',
      'http://MARKET.example/',
      'http://market.example:80/',
      'https://market.example:443/',
      'market.example',
      '',
    ]) {
      expect(ok(SiteOriginSchema, origin), origin).toBe(false);
    }
  });
});

describe('domains', () => {
  test('accepts lowercase dns hosts and ipv4 literals', () => {
    for (const domain of ['example.test', 'sub.example.test', 'localhost', '127.0.0.1']) {
      expect(ok(DomainSchema, domain), domain).toBe(true);
    }
  });

  test('rejects uppercase, schemes, paths and ports', () => {
    for (const domain of [
      'Example.test',
      'https://example.test',
      'example.test/x',
      'example.test:443',
    ]) {
      expect(ok(DomainSchema, domain), domain).toBe(false);
    }
  });

  test('rejects malformed ipv4', () => {
    for (const domain of ['999.0.0.1', '1.2.3', '1.2.3.4.5']) {
      expect(ok(DomainSchema, domain), domain).toBe(false);
    }
  });
});

describe('branded ids are not interchangeable', () => {
  test('a publisher id cannot be used as an entry id at the type level', () => {
    const publisher = v.parse(PublisherIdSchema, 'fixture-author');
    // @ts-expect-error A PublisherId must not satisfy EntryId.
    const wrong: ReturnType<typeof v.parse<typeof EntryIdSchema>> = publisher;
    expect(wrong).toBe('fixture-author');
  });
});
