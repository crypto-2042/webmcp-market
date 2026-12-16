import * as v from 'valibot';

/**
 * Scalar types shared by every catalog record.
 *
 * Everything here is deliberately environment-free: no `node:` imports, no `process`,
 * no filesystem. The same module is imported by the Node build and bundled into the
 * browser, so the page validates the catalog index with the exact schema the build
 * produced it with. Two hand-maintained copies of these rules would drift.
 */

/**
 * The adapter id grammar, byte-for-byte the rule the extension enforces.
 *
 * This is intentionally a local copy of the upstream predicate rather than an import:
 * `packages/catalog` must stay free of the bridge so the browser bundle can include it.
 * A test asserts this regex still accepts what the upstream predicate accepts.
 */
export const ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const MAX_ID_LENGTH = 100;

function isId(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_ID_LENGTH &&
    value.trim() === value &&
    ID_PATTERN.test(value)
  );
}

// Branded ids. Distinct brands make the three id kinds mutually unassignable, so a
// publisher id can never be passed where an entry id is expected even though both are
// strings at runtime.
//
// The brands are declared as exported interfaces rather than as `unique symbol`
// properties: a `unique symbol` cannot be named from another module, which makes any
// exported schema built on it unrepresentable in a declaration file. A phantom optional
// property gives the same assignability guarantee while staying nameable.
export interface EntryIdBrand {
  readonly __entryId: 'EntryId';
}
export interface PublisherIdBrand {
  readonly __publisherId: 'PublisherId';
}
export interface AdapterIdBrand {
  readonly __adapterId: 'AdapterId';
}

export type EntryId = string & EntryIdBrand;
export type PublisherId = string & PublisherIdBrand;
export type AdapterId = string & AdapterIdBrand;

export const EntryIdSchema = v.custom<EntryId>(isId);
export const PublisherIdSchema = v.custom<PublisherId>(isId);
export const AdapterIdSchema = v.custom<AdapterId>(isId);

/**
 * Numeric `major.minor.patch`, no leading zeroes, no prerelease or build suffix.
 * Aliased from the upstream adapter manifest rule; kept in sync by test.
 */
export const VERSION_PATTERN = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

export interface VersionBrand {
  readonly __version: 'Version';
}
export type Version = string & VersionBrand;
export const VersionSchema = v.pipe(
  v.custom<Version>(
    (value) =>
      typeof value === 'string' &&
      value.length <= 64 &&
      value.trim() === value &&
      VERSION_PATTERN.test(value),
  ),
);

/** SHA-256 hex, lowercase. Identical to the upstream digest rule. */
export const DigestSchema = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));

/** A 40-character lowercase hex commit, as recorded for source provenance. */
export const SourceCommitSchema = v.pipe(v.string(), v.regex(/^[0-9a-f]{40}$/));

// Control characters are rejected outright rather than stripped: silently rewriting
// submitted text would make the published catalog differ from what was reviewed.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u;

export const ShortTextSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(200),
  v.check((value) => value.trim().length > 0),
  v.check((value) => !CONTROL_CHARACTERS.test(value)),
);

export const SummarySchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(500),
  v.check((value) => value.trim().length > 0),
  v.check((value) => !CONTROL_CHARACTERS.test(value)),
);

// Long text allows newlines (tabs are still excluded as control characters) but not
// other control bytes.
export const LongTextSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(8192),
  v.check((value) => value.trim().length > 0),
  v.check((value) => !CONTROL_CHARACTERS.test(value)),
);

/**
 * A canonical HTTPS URL with no credentials.
 *
 * Canonicity is checked by comparing the input against `new URL(...).href`, which
 * normalizes host case, percent-encoding and the implicit trailing slash. Comparing
 * against `url.origin` instead would be wrong: `origin` never contains a path, so it
 * would reject every legitimate URL that has one while still accepting a bare origin.
 *
 */
export const HttpsUrlSchema = v.pipe(
  v.string(),
  v.maxLength(2048),
  v.check((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        url.username === '' &&
        url.password === '' &&
        url.href === value
      );
    } catch {
      return false;
    }
  }),
);

/**
 * A canonical origin for the marketplace site. HTTP and HTTPS are both accepted.
 *
 * HTTP is allowed so a test environment without TLS can exercise the handoff UI over
 * `http://127.0.0.1`. This is a deliberate relaxation of the previous HTTPS-only rule;
 * production should still use HTTPS. The extension currently rejects non-HTTPS offer
 * origins, so an HTTP origin makes the page-side action available before the end-to-end
 * path exists — the extension change is tracked upstream.
 *
 * `new URL('https://example.test').href` is `https://example.test/`, so the canonical
 * spelling of an origin carries a trailing slash. This schema is what pins `siteOrigin`
 * to that one spelling, because the browser compares the live `location.origin`
 * (which has no trailing slash) against it at runtime — see the site config check.
 */
export const SiteOriginSchema = v.pipe(
  v.string(),
  v.maxLength(2048),
  v.check((value) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.username === '' &&
      url.password === '' &&
      url.href === value &&
      url.pathname === '/' &&
      url.search === '' &&
      url.hash === ''
    );
  }),
);

/**
 * UTC ISO 8601 with milliseconds.
 *
 * The round-trip comparison does two jobs at once. `2026-02-30T00:00:00.000Z` parses
 * without error in JavaScript but normalizes to March 2nd, so the `toISOString()` result
 * differs from the input and the value is rejected. That single equality therefore
 * covers both "a real calendar date" and "round-trips exactly".
 */
export const DateTimeSchema = v.pipe(
  v.string(),
  v.regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
  v.check((value) => {
    const date = new Date(value);
    return !Number.isNaN(date.getTime()) && date.toISOString() === value;
  }),
);

export const CategorySchema = v.picklist([
  'research',
  'productivity',
  'developer-tools',
  'data',
  'commerce',
  'other',
]);
export type Category = v.InferOutput<typeof CategorySchema>;

/**
 * A canonical lowercase ASCII DNS host or IPv4 literal, with no scheme, path or port.
 * Adapter domains are derived from package match patterns, so the shape is narrow by
 * construction; this schema re-checks it at the catalog boundary.
 */
export const DomainSchema = v.pipe(
  v.string(),
  v.maxLength(253),
  v.check((value) => value === value.toLowerCase()),
  v.check((value) => {
    if (value.length === 0) return false;
    // IPv4 literal: four decimal octets.
    if (/^[0-9.]+$/.test(value)) {
      const parts = value.split('.');
      return (
        parts.length === 4 &&
        parts.every((part) => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255)
      );
    }
    // Single label (e.g. `localhost`) or dotted DNS name of valid labels.
    return value.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  }),
);
export type Domain = v.InferOutput<typeof DomainSchema>;

/**
 * Tags must come from a maintainer-controlled vocabulary, so the schema is built around
 * the supplied list instead of accepting any string. Injection keeps the vocabulary out
 * of the module: the browser would otherwise carry a copy it never uses.
 */
export function tagsSchema(vocabulary: readonly string[]) {
  return v.pipe(
    v.array(v.picklist(vocabulary.length > 0 ? [...vocabulary] : ['__none__'])),
    v.maxLength(10),
    v.check((values) => new Set(values).size === values.length),
  );
}

export const UsageStepSchema = v.strictObject({
  title: ShortTextSchema,
  body: LongTextSchema,
});
export type UsageStep = v.InferOutput<typeof UsageStepSchema>;

export const UsageSchema = v.pipe(v.array(UsageStepSchema), v.minLength(1), v.maxLength(12));
