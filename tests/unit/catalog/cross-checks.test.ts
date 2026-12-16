import { describe, expect, test } from 'vitest';
import * as v from 'valibot';
import {
  AdapterEntrySchema,
  NativeEntrySchema,
  checkCatalog,
  checkEntryStatus,
  checkMinimumVersionEvidence,
  checkOwnership,
  checkReleaseStatus,
  type CatalogEntry,
  type Version,
  DateTimeSchema,
  type Publisher,
  type Release,
  ReleaseSubmissionSchema,
  OwnershipSchema,
} from '../../../packages/catalog/src/index.ts';

type AdapterEntryInput = v.InferInput<typeof AdapterEntrySchema>;
type NativeEntryInput = v.InferInput<typeof NativeEntrySchema>;

const BUILD_TIME = new Date('2026-09-28T12:00:00.000Z');

function adapterEntry(overrides: Partial<AdapterEntryInput> = {}): CatalogEntry {
  return v.parse(AdapterEntrySchema, {
    schemaVersion: 1,
    entryId: 'fixture-reader',
    kind: 'adapter',
    publisherId: 'fixture-author',
    title: 'Fixture Reader',
    summary: 'summary',
    category: 'developer-tools',
    tags: [],
    usage: [{ title: 'step', body: 'body' }],
    supportUrl: 'https://example.test/support',
    status: 'active',
    statusReason: null,
    adapterId: 'fixture-reader',
    recommendedVersion: '1.0.0',
    ...overrides,
  });
}

function nativeEntry(overrides: Partial<NativeEntryInput> = {}): CatalogEntry {
  return v.parse(NativeEntrySchema, {
    schemaVersion: 1,
    entryId: 'fixture-site',
    kind: 'native',
    publisherId: 'fixture-author',
    title: 'Fixture Site',
    summary: 'summary',
    category: 'developer-tools',
    tags: [],
    usage: [{ title: 'step', body: 'body' }],
    supportUrl: 'https://example.test/support',
    status: 'active',
    statusReason: null,
    entryUrl: 'https://example.test/native',
    domains: ['example.test'],
    capabilities: 'capabilities',
    loginRequired: false,
    verification: {
      testedAt: '2026-09-20T10:00:00.000Z',
      agentTabsetVersion: '0.7.0',
      chromeVersion: '153.0.8010.12',
      platform: 'macos',
      evidenceUrl: 'https://example.test/evidence',
      notes: 'notes',
    },
    ownershipEvidenceUrl: null,
    ...overrides,
  });
}

// Parses through the real version schema so tests exercise the same rule production
// does, and narrows away the null of the nullable manifest field.
const version = (value: string): Version => {
  const parsed = v.parse(AdapterEntrySchema.entries.recommendedVersion, value);
  if (parsed === null) throw new Error('unreachable: a version literal is never null');
  return parsed;
};
const publisherId = v.parse(AdapterEntrySchema.entries.publisherId, 'fixture-author');
const entryId = (value: string) => v.parse(AdapterEntrySchema.entries.entryId, value);
const httpsUrl = (value: string) => v.parse(AdapterEntrySchema.entries.supportUrl, value);
// DateTimeSchema is not reachable through the entry schema's entries map, so it is
// imported directly. Parsing rather than casting keeps a bad literal a test failure.
const dateTime = (value: string) => v.parse(DateTimeSchema, value);

const publisher = {
  schemaVersion: 1,
  publisherId,
  displayName: 'Fixture Author',
  profileUrl: 'https://example.test/author',
  repositoryUrl: 'https://example.test/author/repo',
  supportUrl: 'https://example.test/support',
} as Publisher;

function release(overrides: Partial<Release> = {}): Release {
  return {
    schemaVersion: 1,
    adapterId: v.parse(AdapterEntrySchema.entries.adapterId, 'fixture-reader'),
    version: version('1.0.0'),
    publisherId: publisher.publisherId,
    sourceRepository: 'https://example.test/author/fixture-reader',
    sourceCommit: 'be97f55207d7386e62567fa1fa8d1ce1bc0a08e2',
    license: 'MIT',
    licenseUrl: 'https://example.test/author/LICENSE',
    changelog: 'changelog',
    minAgentTabsetVersion: '0.7.0',
    verification: [
      {
        testedAt: '2026-09-20T10:00:00.000Z',
        agentTabsetVersion: '0.7.0',
        chromeVersion: '153.0.8010.12',
        platform: 'macos',
        evidenceUrl: 'https://example.test/evidence',
        notes: 'notes',
      },
    ],
    dataUse: { summary: 'none', destinations: [] },
    status: 'published',
    withdrawalReason: null,
    review: {
      reviewerId: publisher.publisherId,
      reviewedAt: '2026-09-21T10:00:00.000Z',
      evidenceUrl: 'https://example.test/review',
    },
    publishedAt: '2026-09-22T10:00:00.000Z',
    packagePath: `/packages/fixture-reader/1.0.0/${'0'.repeat(64)}.json`,
    packageBytes: 417,
    sourceDigest: '0'.repeat(64),
    packageDigest: '0'.repeat(64),
    manifest: {},
    ...overrides,
  } as Release;
}

const codes = (issues: readonly { code: string }[]) => issues.map((i) => i.code);

/**
 * Re-widens a valid record so an invalid variant can be built from it.
 *
 * The strict schemas must be handed shapes they are expected to reject, which cannot be
 * expressed as the valid output type. Funnelling that through one helper keeps the
 * double assertion out of every individual test.
 */
function asInput(record: object): Record<string, unknown> {
  return { ...record };
}

describe('entry status coupling', () => {
  test('active requires a null statusReason and a recommendation', () => {
    expect(checkEntryStatus(adapterEntry())).toEqual([]);
    expect(codes(checkEntryStatus(adapterEntry({ statusReason: null })))).toEqual([]);
  });

  test('active must not carry a statusReason', () => {
    const issues = checkEntryStatus(adapterEntry({ statusReason: 'why' }));
    expect(codes(issues)).toContain('ACTIVE_WITH_REASON');
  });

  test('active adapter must have a recommended version', () => {
    const issues = checkEntryStatus(adapterEntry({ recommendedVersion: null }));
    expect(codes(issues)).toContain('ACTIVE_WITHOUT_RECOMMENDATION');
  });

  test('deprecated and withdrawn require a reason', () => {
    for (const status of ['deprecated', 'withdrawn'] as const) {
      const issues = checkEntryStatus(
        adapterEntry({ status, statusReason: null, recommendedVersion: null }),
      );
      expect(codes(issues), status).toContain('STATUS_REASON_REQUIRED');
    }
  });

  test('withdrawn must not keep a recommendation', () => {
    const issues = checkEntryStatus(
      adapterEntry({
        status: 'withdrawn',
        statusReason: 'removed',
        recommendedVersion: version('1.0.0'),
      }),
    );
    expect(codes(issues)).toContain('WITHDRAWN_WITH_RECOMMENDATION');
  });

  test('deprecated may keep a historical recommendation', () => {
    const issues = checkEntryStatus(
      adapterEntry({
        status: 'deprecated',
        statusReason: 'superseded',
        recommendedVersion: version('1.0.0'),
      }),
    );
    expect(issues).toEqual([]);
  });

  test('native entries are not subject to adapter recommendation rules', () => {
    expect(checkEntryStatus(nativeEntry({ status: 'active' }))).toEqual([]);
  });
});

describe('release status coupling', () => {
  const submission = (status: 'published' | 'withdrawn', withdrawalReason: string | null) => ({
    adapterId: 'a' as never,
    version: version('1.0.0'),
    status,
    withdrawalReason,
  });

  test('published requires a null withdrawalReason', () => {
    expect(checkReleaseStatus(submission('published', null))).toEqual([]);
    expect(codes(checkReleaseStatus(submission('published', 'x')))).toContain(
      'PUBLISHED_WITH_REASON',
    );
  });

  test('withdrawn requires a withdrawalReason', () => {
    expect(codes(checkReleaseStatus(submission('withdrawn', null)))).toContain(
      'WITHDRAWN_WITHOUT_REASON',
    );
    expect(checkReleaseStatus(submission('withdrawn', 'x'))).toEqual([]);
  });
});

describe('minimum version evidence', () => {
  test('accepts evidence at or above the declared minimum', () => {
    const r = release({ minAgentTabsetVersion: version('0.7.0') });
    expect(checkMinimumVersionEvidence('fixture-reader', r)).toEqual([]);
  });

  test('rejects a minimum above every tested version', () => {
    const r = release({ minAgentTabsetVersion: version('0.8.0') });
    expect(codes(checkMinimumVersionEvidence('fixture-reader', r))).toContain(
      'MIN_VERSION_WITHOUT_EVIDENCE',
    );
  });

  test('compares numerically rather than lexicographically', () => {
    // "0.10.0" > "0.9.0" numerically, so evidence at 0.10.0 satisfies a 0.9.0 minimum.
    const r = release({
      minAgentTabsetVersion: version('0.9.0'),
      verification: [
        {
          testedAt: '2026-09-20T10:00:00.000Z',
          agentTabsetVersion: version('0.10.0'),
          chromeVersion: '153.0.8010.12',
          platform: 'macos',
          evidenceUrl: 'https://example.test/evidence',
          notes: 'notes',
        },
      ],
    });
    expect(checkMinimumVersionEvidence('fixture-reader', r)).toEqual([]);
  });
});

describe('catalog cross checks', () => {
  test('accepts a consistent catalog', () => {
    const issues = checkCatalog(
      {
        entries: [adapterEntry(), nativeEntry()],
        publishers: [publisher],
        releases: [release()],
      },
      BUILD_TIME,
    );
    expect(issues).toEqual([]);
  });

  test('detects a duplicate entry id', () => {
    const issues = checkCatalog(
      {
        entries: [adapterEntry(), adapterEntry()],
        publishers: [publisher],
        releases: [release()],
      },
      BUILD_TIME,
    );
    expect(codes(issues)).toContain('DUPLICATE_ENTRY_ID');
  });

  test('detects a dangling publisher reference', () => {
    const issues = checkCatalog(
      { entries: [adapterEntry()], publishers: [], releases: [release()] },
      BUILD_TIME,
    );
    expect(codes(issues)).toContain('UNKNOWN_PUBLISHER');
  });

  test('detects a release with no owning entry', () => {
    const issues = checkCatalog(
      { entries: [], publishers: [publisher], releases: [release()] },
      BUILD_TIME,
    );
    expect(codes(issues)).toContain('ORPHAN_RELEASE');
  });

  test('requires entryId to equal adapterId in this phase', () => {
    const issues = checkCatalog(
      {
        entries: [adapterEntry({ entryId: entryId('some-alias') })],
        publishers: [publisher],
        releases: [release()],
      },
      BUILD_TIME,
    );
    expect(codes(issues)).toContain('ENTRY_ID_MUST_EQUAL_ADAPTER_ID');
  });

  test('rejects a recommendation pointing at a withdrawn release', () => {
    const issues = checkCatalog(
      {
        entries: [adapterEntry()],
        publishers: [publisher],
        releases: [release({ status: 'withdrawn', withdrawalReason: 'broken' } as never)],
      },
      BUILD_TIME,
    );
    expect(codes(issues)).toContain('RECOMMENDATION_WITHDRAWN');
  });

  test('rejects a recommendation with no matching release', () => {
    const issues = checkCatalog(
      { entries: [adapterEntry()], publishers: [publisher], releases: [] },
      BUILD_TIME,
    );
    expect(codes(issues)).toContain('RECOMMENDATION_MISSING');
  });

  test('rejects a publishedAt in the future', () => {
    const issues = checkCatalog(
      {
        entries: [adapterEntry()],
        publishers: [publisher],
        releases: [release({ publishedAt: dateTime('2027-01-01T00:00:00.000Z') })],
      },
      BUILD_TIME,
    );
    expect(codes(issues)).toContain('PUBLISHED_AT_IN_FUTURE');
  });

  test('allows a withdrawn entry to have no releases', () => {
    const issues = checkCatalog(
      {
        entries: [
          adapterEntry({ status: 'withdrawn', statusReason: 'gone', recommendedVersion: null }),
        ],
        publishers: [publisher],
        releases: [],
      },
      BUILD_TIME,
    );
    expect(codes(issues)).not.toContain('ADAPTER_WITHOUT_RELEASE');
  });

  test('fails loudly rather than truncating above the entry capacity', () => {
    const entries = Array.from({ length: 501 }, (_, index) =>
      adapterEntry({
        entryId: `entry-${index}` as never,
        adapterId: `entry-${index}` as never,
      }),
    );
    const issues = checkCatalog({ entries, publishers: [publisher], releases: [] }, BUILD_TIME);
    expect(codes(issues)).toContain('ENTRY_CAPACITY');
  });

  test('flags a native entryUrl outside its declared domains', () => {
    const issues = checkCatalog(
      {
        entries: [nativeEntry({ entryUrl: httpsUrl('https://other.test/native') })],
        publishers: [publisher],
        releases: [],
      },
      BUILD_TIME,
    );
    expect(codes(issues)).toContain('NATIVE_ENTRY_URL_NOT_IN_DOMAINS');
  });
});

describe('ownership mapping', () => {
  const ownership = (adapterId: string, publisherId: string) =>
    v.parse(OwnershipSchema, {
      schemaVersion: 1,
      owners: [
        {
          adapterId,
          publisherId,
          contributorAccounts: ['fixture-author'],
        },
      ],
    });

  test('accepts a matching adapter owner and publisher', () => {
    expect(
      checkOwnership(
        ownership('fixture-reader', 'fixture-author'),
        [adapterEntry()],
        [release()],
        [publisher],
      ),
    ).toEqual([]);
  });

  test('requires every adapter entry to have an owner', () => {
    const empty = v.parse(OwnershipSchema, { schemaVersion: 1, owners: [] });
    expect(codes(checkOwnership(empty, [adapterEntry()], [release()], [publisher]))).toContain(
      'OWNERSHIP_MISSING',
    );
  });

  test('rejects an entry or release from a different publisher than its owner', () => {
    expect(
      codes(
        checkOwnership(
          ownership('fixture-reader', 'other-publisher'),
          [adapterEntry()],
          [release()],
          [publisher],
        ),
      ),
    ).toContain('OWNERSHIP_PUBLISHER_MISMATCH');
  });

  test('rejects ownership records without a matching adapter entry', () => {
    expect(
      codes(checkOwnership(ownership('ghost-adapter', 'fixture-author'), [], [], [publisher])),
    ).toContain('OWNERSHIP_UNKNOWN_ADAPTER');
  });

  test('rejects ownership records for a publisher that does not exist', () => {
    expect(
      codes(
        checkOwnership(
          ownership('fixture-reader', 'unknown-publisher'),
          [adapterEntry()],
          [release()],
          [publisher],
        ),
      ),
    ).toContain('OWNERSHIP_UNKNOWN_PUBLISHER');
  });
});

describe('native entry has no install surface', () => {
  test('rejects an adapterId on a native entry', () => {
    const result = v.safeParse(NativeEntrySchema, {
      ...asInput(nativeEntry()),
      adapterId: 'fixture-reader',
    });
    expect(result.success).toBe(false);
  });

  test('rejects a recommendedVersion on a native entry', () => {
    const result = v.safeParse(NativeEntrySchema, {
      ...asInput(nativeEntry()),
      recommendedVersion: '1.0.0',
    });
    expect(result.success).toBe(false);
  });
});

describe('adapter entry rejects duplicated release facts', () => {
  test('rejects tools, matches and package paths on the entry', () => {
    for (const extra of [
      { tools: [] },
      { matches: ['https://example.test/*'] },
      { packagePath: '/packages/x/1.0.0/' + '0'.repeat(64) + '.json' },
      { author: 'someone' },
    ]) {
      const result = v.safeParse(AdapterEntrySchema, {
        ...asInput(adapterEntry()),
        ...extra,
      });
      expect(result.success, JSON.stringify(extra)).toBe(false);
    }
  });
});

describe('release submission strictness', () => {
  test('rejects unknown fields on a submission', () => {
    const result = v.safeParse(ReleaseSubmissionSchema, {
      ...asInput(release()),
      // A submitter must not be able to write build-derived facts by hand.
      packageDigest: '1'.repeat(64),
    });
    expect(result.success).toBe(false);
  });

  test('accepts a well-formed submission', () => {
    // The submission record is the release minus every build-derived field.
    const { packagePath, packageBytes, sourceDigest, packageDigest, manifest, ...submission } =
      release();
    void packagePath;
    void packageBytes;
    void sourceDigest;
    void packageDigest;
    void manifest;
    expect(v.safeParse(ReleaseSubmissionSchema, submission).success).toBe(true);
  });
});
