import { type CatalogEntry } from './entry.ts';
import type { Ownership, Publisher, Release, ReleaseSubmission } from './records.ts';

/**
 * A single reason a catalog is not publishable.
 *
 * Issues carry a stable machine-readable code so tests can assert the specific rule
 * that fired, rather than matching on prose that will change.
 */
export interface Issue {
  readonly code: string;
  readonly path: string;
  readonly detail: string;
}

export function issue(code: string, path: string, detail: string): Issue {
  return { code, path, detail };
}

/** Catalog scale limits. Reaching one fails the build; nothing is ever truncated. */
export const MAX_ENTRIES = 500;
export const MAX_PUBLISHERS = 500;
export const MAX_RELEASES_PER_ADAPTER = 50;

/**
 * Compares two schema versions component by component.
 *
 * Go through BigInt rather than Number: the version grammar permits components far
 * beyond `Number.MAX_SAFE_INTEGER`, and a lexicographic comparison would order "10"
 * before "9". BigInt removes the question instead of arguing it cannot arise.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string): readonly [bigint, bigint, bigint] => {
    const parts = value.split('.');
    if (parts.length !== 3) throw new Error(`Not a schema version: ${value}`);
    const [major, minor, patch] = parts as [string, string, string];
    return [BigInt(major), BigInt(minor), BigInt(patch)];
  };
  const [aMajor, aMinor, aPatch] = parse(a);
  const [bMajor, bMinor, bPatch] = parse(b);
  if (aMajor !== bMajor) return aMajor < bMajor ? -1 : 1;
  if (aMinor !== bMinor) return aMinor < bMinor ? -1 : 1;
  if (aPatch !== bPatch) return aPatch < bPatch ? -1 : 1;
  return 0;
}

/** The highest version in a list, or `undefined` for an empty list. */
export function highestVersion(versions: readonly string[]): string | undefined {
  let best: string | undefined;
  for (const version of versions) {
    if (best === undefined || compareVersions(version, best) > 0) best = version;
  }
  return best;
}

/**
 * Fails when `publishedAt` is in the future.
 *
 * The build time is passed in rather than read here so the check is deterministic in
 * tests and so a rebuilt catalog cannot quietly change its own history.
 */
export function checkPublishedAt(
  release: Pick<Release, 'adapterId' | 'version' | 'publishedAt'>,
  buildTime: Date,
): Issue[] {
  const published = new Date(release.publishedAt);
  if (published.getTime() > buildTime.getTime()) {
    return [
      issue(
        'PUBLISHED_AT_IN_FUTURE',
        `${release.adapterId}@${release.version}`,
        `publishedAt ${release.publishedAt} is after the build time`,
      ),
    ];
  }
  return [];
}

/**
 * Couples `status` to `statusReason` and `recommendedVersion`.
 *
 * These rules cannot live in the schema because they relate two sibling fields whose
 * permitted combinations depend on which of the three statuses is present.
 */
export function checkEntryStatus(entry: CatalogEntry): Issue[] {
  const issues: Issue[] = [];
  const at = entry.entryId;
  const wantsReason = entry.status !== 'active';

  if (wantsReason && entry.statusReason === null) {
    issues.push(
      issue('STATUS_REASON_REQUIRED', at, `status "${entry.status}" requires a statusReason`),
    );
  }
  if (!wantsReason && entry.statusReason !== null) {
    issues.push(issue('ACTIVE_WITH_REASON', at, 'an active entry must not carry a statusReason'));
  }

  if (entry.kind !== 'adapter') return issues;

  if (entry.status === 'active' && entry.recommendedVersion === null) {
    issues.push(
      issue('ACTIVE_WITHOUT_RECOMMENDATION', at, 'an active adapter needs a recommended version'),
    );
  }
  if (entry.status === 'withdrawn' && entry.recommendedVersion !== null) {
    issues.push(
      issue(
        'WITHDRAWN_WITH_RECOMMENDATION',
        at,
        'a withdrawn entry must not keep a recommended version',
      ),
    );
  }
  return issues;
}

/** Couples a release's `status` to its `withdrawalReason`, in both directions. */
export function checkReleaseStatus(
  release: Pick<ReleaseSubmission, 'adapterId' | 'version' | 'status' | 'withdrawalReason'>,
): Issue[] {
  const at = `${release.adapterId}@${release.version}`;
  if (release.status === 'published' && release.withdrawalReason !== null) {
    return [
      issue('PUBLISHED_WITH_REASON', at, 'a published release must not carry a withdrawalReason'),
    ];
  }
  if (release.status === 'withdrawn' && release.withdrawalReason === null) {
    return [
      issue('WITHDRAWN_WITHOUT_REASON', at, 'a withdrawn release requires a withdrawalReason'),
    ];
  }
  return [];
}

export interface CatalogInput {
  readonly entries: readonly CatalogEntry[];
  readonly publishers: readonly Publisher[];
  readonly releases: readonly Release[];
}

/**
 * Publication authority is an explicit maintainer mapping.
 *
 * The contributor account list is reviewed by a maintainer in the pull request; the build
 * can still enforce the part that is data: every adapter has an owner and every entry,
 * release and ownership record agrees on the publisher.
 */
export function checkOwnership(
  ownership: Ownership,
  entries: readonly CatalogEntry[],
  releases: readonly Release[],
  publishers: readonly Publisher[],
): Issue[] {
  const issues: Issue[] = [];
  const owners = new Map(ownership.owners.map((owner) => [owner.adapterId, owner]));
  const publisherIds = new Set(publishers.map((publisher) => publisher.publisherId));
  const adapterEntries = new Map(
    entries.filter((entry) => entry.kind === 'adapter').map((entry) => [entry.adapterId, entry]),
  );

  for (const owner of ownership.owners) {
    if (!publisherIds.has(owner.publisherId)) {
      issues.push(
        issue(
          'OWNERSHIP_UNKNOWN_PUBLISHER',
          owner.adapterId,
          `owner publisher "${owner.publisherId}" is not defined`,
        ),
      );
    }
    const entry = adapterEntries.get(owner.adapterId);
    if (entry === undefined) {
      issues.push(
        issue(
          'OWNERSHIP_UNKNOWN_ADAPTER',
          owner.adapterId,
          'ownership lists an adapter that has no catalog entry',
        ),
      );
      continue;
    }
    if (entry.publisherId !== owner.publisherId) {
      issues.push(
        issue(
          'OWNERSHIP_PUBLISHER_MISMATCH',
          entry.entryId,
          `entry publisher "${entry.publisherId}" does not match owner "${owner.publisherId}"`,
        ),
      );
    }
  }

  for (const entry of adapterEntries.values()) {
    if (!owners.has(entry.adapterId)) {
      issues.push(
        issue('OWNERSHIP_MISSING', entry.entryId, 'adapter has no entry in content/ownership.json'),
      );
    }
  }

  for (const release of releases) {
    const owner = owners.get(release.adapterId);
    if (owner !== undefined && owner.publisherId !== release.publisherId) {
      issues.push(
        issue(
          'OWNERSHIP_PUBLISHER_MISMATCH',
          `${release.adapterId}@${release.version}`,
          `release publisher "${release.publisherId}" does not match owner "${owner.publisherId}"`,
        ),
      );
    }
  }

  return issues;
}

/**
 * Every cross-record rule, in one pass.
 *
 * Ordered so that structural problems (duplicate and dangling ids) are reported before
 * the rules that depend on them, which keeps a single build's output readable.
 */
export function checkCatalog(input: CatalogInput, buildTime: Date): Issue[] {
  const issues: Issue[] = [];
  const { entries, publishers, releases } = input;

  if (entries.length > MAX_ENTRIES) {
    issues.push(
      issue('ENTRY_CAPACITY', 'entries', `${entries.length} entries exceeds ${MAX_ENTRIES}`),
    );
  }
  if (publishers.length > MAX_PUBLISHERS) {
    issues.push(
      issue(
        'PUBLISHER_CAPACITY',
        'publishers',
        `${publishers.length} publishers exceeds ${MAX_PUBLISHERS}`,
      ),
    );
  }

  const publisherIds = new Set<string>();
  for (const publisher of publishers) {
    if (publisherIds.has(publisher.publisherId)) {
      issues.push(
        issue('DUPLICATE_PUBLISHER_ID', publisher.publisherId, 'publisher id appears twice'),
      );
    }
    publisherIds.add(publisher.publisherId);
  }

  const entryIds = new Set<string>();
  const adapterToEntry = new Map<string, string>();
  for (const entry of entries) {
    if (entryIds.has(entry.entryId)) {
      issues.push(issue('DUPLICATE_ENTRY_ID', entry.entryId, 'entry id appears twice'));
    }
    entryIds.add(entry.entryId);

    if (!publisherIds.has(entry.publisherId)) {
      issues.push(
        issue(
          'UNKNOWN_PUBLISHER',
          entry.entryId,
          `publisherId "${entry.publisherId}" is not defined`,
        ),
      );
    }

    issues.push(...checkEntryStatus(entry));

    if (entry.kind !== 'adapter') {
      // entryUrl must live on a domain the entry claims. Without this the link and the
      // declared domains could point at different sites.
      const entryHost = new URL(entry.entryUrl).hostname;
      if (!entry.domains.includes(entryHost)) {
        issues.push(
          issue(
            'NATIVE_ENTRY_URL_NOT_IN_DOMAINS',
            entry.entryId,
            `entryUrl host "${entryHost}" is not one of the declared domains`,
          ),
        );
      }
      continue;
    }

    // One adapter id maps to exactly one entry. The first phase also requires the ids to
    // be equal so there is no second alias route to keep consistent.
    const existing = adapterToEntry.get(entry.adapterId);
    if (existing !== undefined) {
      issues.push(
        issue(
          'DUPLICATE_ADAPTER_ENTRY',
          entry.entryId,
          `adapterId is already claimed by "${existing}"`,
        ),
      );
    }
    adapterToEntry.set(entry.adapterId, entry.entryId);

    // The two ids are branded separately so they cannot be swapped at a call site. This
    // is the one place the phase rule requires comparing their runtime text, so both are
    // widened explicitly rather than weakening the brands.
    if ((entry.entryId as string) !== (entry.adapterId as string)) {
      issues.push(
        issue(
          'ENTRY_ID_MUST_EQUAL_ADAPTER_ID',
          entry.entryId,
          'entryId must equal adapterId in this phase',
        ),
      );
    }
  }

  const byAdapter = new Map<string, Release[]>();
  for (const release of releases) {
    const at = `${release.adapterId}@${release.version}`;

    if (!publisherIds.has(release.publisherId)) {
      issues.push(
        issue('UNKNOWN_PUBLISHER', at, `publisherId "${release.publisherId}" is not defined`),
      );
    }
    const owner = adapterToEntry.get(release.adapterId);
    if (owner === undefined) {
      issues.push(issue('ORPHAN_RELEASE', at, 'no entry claims this adapterId'));
    }
    issues.push(...checkReleaseStatus(release));
    issues.push(...checkPublishedAt(release, buildTime));

    const list = byAdapter.get(release.adapterId);
    if (list === undefined) byAdapter.set(release.adapterId, [release]);
    else list.push(release);
  }

  for (const entry of entries) {
    if (entry.kind !== 'adapter') continue;
    const list = byAdapter.get(entry.adapterId) ?? [];

    if (list.length > MAX_RELEASES_PER_ADAPTER) {
      issues.push(
        issue(
          'RELEASE_CAPACITY',
          entry.entryId,
          `${list.length} releases exceeds ${MAX_RELEASES_PER_ADAPTER}`,
        ),
      );
    }
    if (entry.status !== 'withdrawn' && list.length === 0) {
      issues.push(
        issue(
          'ADAPTER_WITHOUT_RELEASE',
          entry.entryId,
          'a listed adapter needs at least one release',
        ),
      );
    }

    const recommended = entry.recommendedVersion;
    if (recommended === null) continue;

    const match = list.find((release) => release.version === recommended);
    if (match === undefined) {
      issues.push(
        issue(
          'RECOMMENDATION_MISSING',
          entry.entryId,
          `recommendedVersion ${recommended} has no release`,
        ),
      );
      continue;
    }
    if (match.status !== 'published') {
      issues.push(
        issue(
          'RECOMMENDATION_WITHDRAWN',
          entry.entryId,
          `recommendedVersion ${recommended} is withdrawn`,
        ),
      );
    }
    issues.push(...checkMinimumVersionEvidence(entry.entryId, match));
  }

  return issues;
}

/**
 * A release declares the oldest runtime it supports, so it must carry verification
 * evidence from at least that version.
 */
export function checkMinimumVersionEvidence(at: string, release: Release): Issue[] {
  const tested = release.verification.map((record) => record.agentTabsetVersion);
  const satisfies = tested.some(
    (version) => compareVersions(version, release.minAgentTabsetVersion) >= 0,
  );
  if (satisfies) return [];
  return [
    issue(
      'MIN_VERSION_WITHOUT_EVIDENCE',
      at,
      `minAgentTabsetVersion ${release.minAgentTabsetVersion} exceeds every tested version`,
    ),
  ];
}
