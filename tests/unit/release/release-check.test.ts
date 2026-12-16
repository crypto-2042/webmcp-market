import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { runReleaseCheck } from '../../../scripts/release-check-lib.ts';

/**
 * `check:release` is the only thing standing between a development build and a published
 * one, so its blocking behaviour is tested rather than assumed. Each test introduces one
 * defect into an otherwise valid release and asserts the specific finding appears.
 *
 * The harness builds a release-shaped directory from the fixtures, renaming the fixture
 * identifiers so the leakage check does not fire on every case.
 */

const CWD = process.cwd();
let root: string;

/**
 * A minimal valid `detail` block.
 *
 * The index schema requires it, so a hand-built fixture must satisfy the same contract a
 * generated one does. Building it here keeps the test about the release check rather than
 * about the index shape.
 */
const EMPTY_DETAIL = {
  recommendedVersion: null,
  tools: [],
  usage: [{ title: 't', body: 'b' }],
  supportUrl: 'https://support.invalid/help',
  license: null,
  sourceRepository: null,
  packageBytes: null,
  dataUseSummary: null,
  entryUrl: null,
  capabilities: null,
  loginRequired: null,
  verification: null,
  statusReason: null,
};

interface Shaped {
  contentDir: string;
  outDir: string;
  siteConfig: string;
  baseline: string;
}

const shaped: Shaped = {
  contentDir: '',
  outDir: '',
  siteConfig: '',
  baseline: '',
};

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'release-check-'));
  shaped.contentDir = join(root, 'content');
  shaped.outDir = join(root, 'dist');
  shaped.siteConfig = join(root, 'site.json');
  shaped.baseline = join(root, 'baseline.json');
  await cp(join(CWD, 'tests', 'fixtures', 'catalog'), shaped.contentDir, { recursive: true });
  await writeFile(
    shaped.baseline,
    JSON.stringify({ schemaVersion: 1, packages: {}, withdrawn: [] }),
  );
  await writeFile(
    shaped.siteConfig,
    JSON.stringify({
      schemaVersion: 1,
      mode: 'download-only',
      siteOrigin: 'https://market.webmcp.invalid/',
      supportUrl: 'https://support.webmcp.invalid/help',
      securityContact: 'security at webmcp dot invalid',
      logRetentionDays: 14,
    }),
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Runs the check against a directory that need not be fully built. */
async function check(overrides: Partial<Parameters<typeof runReleaseCheck>[0]> = {}) {
  const findings = await runReleaseCheck({
    cwd: CWD,
    outDir: shaped.outDir,
    contentDir: shaped.contentDir,
    generatedDir: join(CWD, '.generated'),
    baselinePath: shaped.baseline,
    siteConfigPath: shaped.siteConfig,
    // Empty so the leakage check is exercised explicitly rather than incidentally.
    fixtureIds: [],
    ...overrides,
  });
  return findings.map((finding) => finding.code);
}

describe('build provenance', () => {
  test('blocks a release built with the dirty-checkout override', async () => {
    const previous = process.env['AGENT_TABSET_ALLOW_DIRTY'];
    process.env['AGENT_TABSET_ALLOW_DIRTY'] = '1';
    try {
      // Without this the pinning guarantee is void: the artifact would not be
      // reproducible from the locked revision.
      expect(await check()).toContain('ALLOW_DIRTY_SET');
    } finally {
      if (previous === undefined) delete process.env['AGENT_TABSET_ALLOW_DIRTY'];
      else process.env['AGENT_TABSET_ALLOW_DIRTY'] = previous;
    }
  });

  test('accepts an explicitly unset or falsey value', async () => {
    const previous = process.env['AGENT_TABSET_ALLOW_DIRTY'];
    try {
      for (const value of [undefined, '', '0']) {
        if (value === undefined) delete process.env['AGENT_TABSET_ALLOW_DIRTY'];
        else process.env['AGENT_TABSET_ALLOW_DIRTY'] = value;
        expect(await check(), `value ${String(value)}`).not.toContain('ALLOW_DIRTY_SET');
      }
    } finally {
      if (previous === undefined) delete process.env['AGENT_TABSET_ALLOW_DIRTY'];
      else process.env['AGENT_TABSET_ALLOW_DIRTY'] = previous;
    }
  });
});

describe('site configuration', () => {
  test('requires an explicit log retention policy', async () => {
    const path = join(root, 'no-retention.json');
    await writeFile(
      path,
      JSON.stringify({
        schemaVersion: 1,
        mode: 'download-only',
        siteOrigin: null,
        supportUrl: 'https://support.webmcp.invalid/help',
        securityContact: 'security at webmcp dot invalid',
        logRetentionDays: null,
      }),
    );
    // The privacy page must state the host's real retention; claiming "no logs" is not
    // something a static site can support.
    expect(await check({ siteConfigPath: path })).toContain('LOG_RETENTION_UNSET');
  });

  test('rejects a placeholder security contact', async () => {
    const path = join(root, 'placeholder-contact.json');
    await writeFile(
      path,
      JSON.stringify({
        schemaVersion: 1,
        mode: 'download-only',
        siteOrigin: null,
        supportUrl: 'https://support.webmcp.invalid/help',
        securityContact: 'security@example.test',
        logRetentionDays: 14,
      }),
    );
    expect(await check({ siteConfigPath: path })).toContain('SECURITY_CONTACT_PLACEHOLDER');
  });

  test('rejects placeholder hosts', async () => {
    const path = join(root, 'placeholder-url.json');
    await writeFile(
      path,
      JSON.stringify({
        schemaVersion: 1,
        mode: 'download-only',
        siteOrigin: null,
        supportUrl: 'https://example.test/support',
        securityContact: 'security at webmcp dot invalid',
        logRetentionDays: 14,
      }),
    );
    expect(await check({ siteConfigPath: path })).toContain('PLACEHOLDER_URL');
  });
});

test('blocks release of a local Jira preview', async () => {
  const outDir = join(root, 'local-jira-preview');
  const { mkdir } = await import('node:fs/promises');
  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, '.local-preview'), 'local Jira preview\n');
  expect(await check({ outDir })).toContain('LOCAL_PREVIEW');
});

describe('fixture leakage', () => {
  test('blocks a build whose published index still names a fixture entry', async () => {
    // The realistic mistake is a build pointed at tests/fixtures/, so the check reads the built
    // index rather than scanning sources for stray files.
    const outDir = join(root, 'leaky-dist');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(outDir, 'catalog', 'v1'), { recursive: true });
    await writeFile(
      join(outDir, 'catalog', 'v1', 'index.json'),
      JSON.stringify({
        schemaVersion: 1,
        entries: [
          {
            entryId: 'fixture-reader',
            kind: 'adapter',
            title: 'Fixture Reader',
            summary: 'fixture',
            category: 'other',
            tags: [],
            domains: [],
            status: 'active',
            detailPath: '/adapters/fixture-reader/',
            detail: EMPTY_DETAIL,
          },
        ],
      }),
    );

    const findings = await check({ outDir, fixtureIds: ['fixture-reader'] });
    expect(findings).toContain('FIXTURE_LEAKED');
  });

  test('does not flag a release whose entries are not fixtures', async () => {
    const outDir = join(root, 'clean-dist');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(outDir, 'catalog', 'v1'), { recursive: true });
    await writeFile(
      join(outDir, 'catalog', 'v1', 'index.json'),
      JSON.stringify({ schemaVersion: 1, entries: [] }),
    );
    expect(await check({ outDir, fixtureIds: ['fixture-reader'] })).not.toContain('FIXTURE_LEAKED');
  });
});

describe('header contract', () => {
  test('blocks a release with no header file', async () => {
    const outDir = join(root, 'no-headers');
    const findings = await check({ outDir });
    // Without headers the package no-store rule and the CSP cannot be enforced.
    expect(findings).toContain('HEADERS_MISSING');
  });

  test('blocks a header file that weakens the CSP', async () => {
    const outDir = join(root, 'weak-csp');
    await cp(shaped.contentDir, outDir, { recursive: true });
    await writeFile(
      join(outDir, '_headers'),
      [
        '/*',
        "  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'",
        '  X-Content-Type-Options: nosniff',
        '  Referrer-Policy: no-referrer',
      ].join('\n'),
    );
    const findings = await check({ outDir });
    expect(findings).toContain('CSP_WEAKENED');
    // The required rules are also absent from this minimal file.
    expect(findings).toContain('HEADER_RULE_MISSING');
  });
});

describe('index size', () => {
  test('blocks a release with no search index', async () => {
    expect(await check({ outDir: join(root, 'no-index') })).toContain('INDEX_MISSING');
  });

  test('blocks an index over the byte cap', async () => {
    const outDir = join(root, 'big-index');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(outDir, 'catalog', 'v1'), { recursive: true });
    const entries = Array.from({ length: 6000 }, (_, index) => ({
      entryId: `entry-${index}`,
      kind: 'adapter',
      title: 'x'.repeat(200),
      summary: 'y'.repeat(500),
      category: 'other',
      tags: [],
      domains: [],
      status: 'active',
      detailPath: `/adapters/entry-${index}/`,
      detail: EMPTY_DETAIL,
    }));
    await writeFile(
      join(outDir, 'catalog', 'v1', 'index.json'),
      JSON.stringify({ schemaVersion: 1, entries }),
    );
    expect(await check({ outDir })).toContain('INDEX_TOO_LARGE');
  });
});

describe('V3 release artifacts', () => {
  test('rejects extra whitespace even when the canonical digest still matches', async () => {
    const dir = join(shaped.contentDir, 'releases', 'fixture-v3-reader', '3.0.0');
    const record = JSON.parse(await readFile(join(dir, 'release.json'), 'utf8')) as {
      packagePath: string;
    };
    const outDir = join(root, 'padded');
    const path = join(outDir, record.packagePath);
    await mkdir(join(path, '..'), { recursive: true });
    const pack = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as unknown;
    await writeFile(path, JSON.stringify(pack) + '  ');
    expect(await check({ outDir })).toContain('PACKAGE_BYTES_MISMATCH');
  });

  test('blocks an update when the trusted previous manifest is missing', async () => {
    const baselinePath = join(root, 'missing-history.json');
    await writeFile(
      baselinePath,
      JSON.stringify({
        schemaVersion: 1,
        packages: {
          'fixture-v3-reader@2.5.0': {
            packageDigest: 'a'.repeat(64),
            sourceDigest: 'b'.repeat(64),
          },
        },
        withdrawn: [],
      }),
    );
    expect(await check({ baselinePath })).toContain('UPDATE_HISTORY_MISSING');
  });
});

describe('baseline', () => {
  test('an absent baseline blocks the release instead of restarting the record', async () => {
    const findings = await check({ baselinePath: join(root, 'does-not-exist.json') });
    expect(findings).toContain('BASELINE_MISSING');
    // Without an existing baseline the immutability check cannot say what shipped.
    expect(findings).not.toContain('IMMUTABLE_PACKAGE_CHANGED');
  });

  test('a malformed baseline blocks the release', async () => {
    const path = join(root, 'malformed-baseline.json');
    await writeFile(path, '{ not json');
    expect(await check({ baselinePath: path })).toContain('BASELINE_INVALID');
  });

  test('blocks a version whose recorded digest changed since publication', async () => {
    const baseline = join(root, 'changed.json');
    const contentDir = join(root, 'changed-content');
    await cp(shaped.contentDir, contentDir, { recursive: true });

    const releasePath = join(contentDir, 'releases', 'fixture-reader', '1.0.0', 'release.json');
    const release = JSON.parse(await readFile(releasePath, 'utf8')) as {
      adapterId: string;
      version: string;
      packageDigest: string;
      sourceDigest: string;
    };

    await writeFile(
      baseline,
      JSON.stringify({
        schemaVersion: 1,
        packages: {
          [`${release.adapterId}@${release.version}`]: {
            packageDigest: 'f'.repeat(64),
            sourceDigest: release.sourceDigest,
          },
        },
        withdrawn: [],
      }),
    );

    const findings = await check({ baselinePath: baseline, contentDir });
    // A released version can never change its bytes; a fix must be a new version.
    expect(findings).toContain('IMMUTABLE_PACKAGE_CHANGED');
  });

  test('blocks republishing a version that was withdrawn', async () => {
    const baseline = join(root, 'withdrawn.json');
    await writeFile(
      baseline,
      JSON.stringify({
        schemaVersion: 1,
        packages: {},
        withdrawn: ['fixture-reader@1.0.0'],
      }),
    );
    // The fixture release is published, and the baseline records it as withdrawn.
    expect(await check({ baselinePath: baseline })).toContain('WITHDRAWN_REVIVED');
  });
});

describe('catalog issues surface as findings', () => {
  test('a broken catalog blocks the release with its own code', async () => {
    const contentDir = join(root, 'broken-content');
    await cp(shaped.contentDir, contentDir, { recursive: true });
    const entryPath = join(contentDir, 'entries', 'fixture-reader.json');
    const entry = JSON.parse(await readFile(entryPath, 'utf8')) as Record<string, unknown>;
    entry['recommendedVersion'] = '9.9.9';
    await writeFile(entryPath, JSON.stringify(entry));

    const findings = await check({ contentDir });
    expect(findings.some((code) => code.startsWith('CATALOG_'))).toBe(true);
  });
});
