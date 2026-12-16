import * as v from 'valibot';
import {
  AdapterIdSchema,
  DateTimeSchema,
  HttpsUrlSchema,
  LongTextSchema,
  PublisherIdSchema,
  ShortTextSchema,
  VersionSchema,
} from './primitives.ts';

/** `content/publishers/<publisherId>.json` */
export const PublisherSchema = v.strictObject({
  schemaVersion: v.literal(1),
  publisherId: PublisherIdSchema,
  displayName: ShortTextSchema,
  profileUrl: HttpsUrlSchema,
  repositoryUrl: HttpsUrlSchema,
  supportUrl: HttpsUrlSchema,
});
export type Publisher = v.InferOutput<typeof PublisherSchema>;

/**
 * `content/ownership.json`.
 *
 * Publication rights are not inferred from a profile URL or an author string. This file
 * is the only record that maps an adapter to the publisher allowed to submit it, and it
 * is protected by CODEOWNERS so a contribution pull request cannot grant itself rights
 * by editing it.
 */
export const OwnershipSchema = v.strictObject({
  schemaVersion: v.literal(1),
  owners: v.pipe(
    v.array(
      v.strictObject({
        adapterId: AdapterIdSchema,
        publisherId: PublisherIdSchema,
        contributorAccounts: v.pipe(
          v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(100))),
          v.minLength(1),
          v.maxLength(10),
          v.check((values) => new Set(values).size === values.length),
        ),
      }),
    ),
    v.check((owners) => new Set(owners.map((owner) => owner.adapterId)).size === owners.length),
  ),
});
export type Ownership = v.InferOutput<typeof OwnershipSchema>;

/**
 * A platform verification record.
 *
 * Deliberately scoped to one environment. There is no field for "supported platforms",
 * because a single run on one machine cannot establish support anywhere else.
 */
export const VerificationSchema = v.strictObject({
  testedAt: DateTimeSchema,
  agentTabsetVersion: VersionSchema,
  // Four non-negative decimal components, each at most 65535, no leading zeroes.
  chromeVersion: v.pipe(
    v.string(),
    v.check((value) => {
      const parts = value.split('.');
      if (parts.length !== 4) return false;
      return parts.every((part) => /^(0|[1-9][0-9]{0,4})$/.test(part) && Number(part) <= 65535);
    }),
  ),
  platform: v.picklist(['macos', 'linux', 'windows']),
  evidenceUrl: HttpsUrlSchema,
  notes: LongTextSchema,
});
export type Verification = v.InferOutput<typeof VerificationSchema>;

/**
 * Where an adapter may send data at runtime, as reviewed against its source.
 *
 * This is a declaration, not an enforced sandbox: the marketplace cannot restrict a
 * package's network access, so the field must be described to users as a reviewed claim
 * rather than a guarantee.
 */
export const DataUseSchema = v.strictObject({
  summary: LongTextSchema,
  destinations: v.pipe(v.array(HttpsUrlSchema), v.maxLength(32)),
});
export type DataUse = v.InferOutput<typeof DataUseSchema>;

/**
 * `content/releases/<adapterId>/<version>/release.json` — the submission record.
 *
 * The `review` block here is data only. CI verifies the approval fact from the protected
 * pull-request review and protected configuration; an author writing a reviewer id into
 * this file does not publish anything by itself.
 */
export const ReleaseSubmissionSchema = v.strictObject({
  schemaVersion: v.literal(1),
  adapterId: AdapterIdSchema,
  version: VersionSchema,
  publisherId: PublisherIdSchema,
  sourceRepository: HttpsUrlSchema,
  sourceCommit: v.pipe(v.string(), v.regex(/^[0-9a-f]{40}$/)),
  license: ShortTextSchema,
  licenseUrl: HttpsUrlSchema,
  changelog: LongTextSchema,
  minAgentTabsetVersion: VersionSchema,
  verification: v.pipe(v.array(VerificationSchema), v.minLength(1), v.maxLength(10)),
  dataUse: DataUseSchema,
  status: v.picklist(['published', 'withdrawn']),
  withdrawalReason: v.nullable(LongTextSchema),
  review: v.strictObject({
    reviewerId: PublisherIdSchema,
    reviewedAt: DateTimeSchema,
    evidenceUrl: HttpsUrlSchema,
  }),
  publishedAt: DateTimeSchema,
});
export type ReleaseSubmission = v.InferOutput<typeof ReleaseSubmissionSchema>;

/**
 * The published release: the submission plus fields the build derives from the actual
 * package. Nothing in the derived half is ever read from a submission.
 */
export const ReleaseSchema = v.strictObject({
  ...ReleaseSubmissionSchema.entries,
  packagePath: v.pipe(v.string(), v.regex(/^\/packages\/[^/]+\/[^/]+\/[0-9a-f]{64}\.json$/)),
  packageBytes: v.pipe(v.number(), v.integer(), v.minValue(1)),
  sourceDigest: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
  packageDigest: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
  // The canonical manifest parsed by the shared schema. `unknown` here because the
  // catalog package must not import the bridge; the build validates it with the shared
  // schema before it reaches this field.
  manifest: v.unknown(),
});
export type Release = v.InferOutput<typeof ReleaseSchema>;
