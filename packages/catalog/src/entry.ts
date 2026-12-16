import * as v from 'valibot';
import {
  AdapterIdSchema,
  CategorySchema,
  DomainSchema,
  EntryIdSchema,
  HttpsUrlSchema,
  LongTextSchema,
  PublisherIdSchema,
  ShortTextSchema,
  SiteOriginSchema,
  SummarySchema,
  UsageSchema,
  VersionSchema,
  tagsSchema,
} from './primitives.ts';
import { VerificationSchema } from './records.ts';

/**
 * Fields every catalog entry carries, adapter or native.
 *
 * `statusReason` is nullable rather than optional: the rules couple it to `status`, and
 * a field that may be absent as well as null would make "active with no reason" and
 * "active with a reason field omitted" indistinguishable at the schema boundary.
 */
const CommonEntryFields = {
  schemaVersion: v.literal(1),
  entryId: EntryIdSchema,
  publisherId: PublisherIdSchema,
  title: ShortTextSchema,
  summary: SummarySchema,
  category: CategorySchema,
  // Shape-only tag list. `adapterEntrySchema` / `nativeEntrySchema` re-bind this to the
  // maintainer vocabulary; this form exists so the branch schemas are usable standalone
  // (tests, tooling) without importing a site-specific word list.
  tags: v.pipe(
    v.array(ShortTextSchema),
    v.maxLength(10),
    v.check((values) => new Set(values).size === values.length),
  ),
  usage: UsageSchema,
  supportUrl: HttpsUrlSchema,
  status: v.picklist(['active', 'deprecated', 'withdrawn']),
  statusReason: v.nullable(LongTextSchema),
};

export const EntryStatusSchema = v.picklist(['active', 'deprecated', 'withdrawn']);
export type EntryStatus = v.InferOutput<typeof EntryStatusSchema>;

export const EntryKindSchema = v.picklist(['adapter', 'native']);
export type EntryKind = v.InferOutput<typeof EntryKindSchema>;

/**
 * Adapter entries.
 *
 * The entry deliberately does not repeat tools, versions, domains, authors or package
 * paths. Those are derived from the released package so that a catalog page can never
 * disagree with the bytes a user actually downloads.
 */
export const AdapterEntrySchema = v.strictObject({
  ...CommonEntryFields,
  kind: v.literal('adapter'),
  adapterId: AdapterIdSchema,
  recommendedVersion: v.nullable(VersionSchema),
});
export type AdapterEntry = v.InferOutput<typeof AdapterEntrySchema>;

/**
 * Native WebMCP entries: a site that speaks the protocol itself.
 *
 * There is no adapter id, release or install field by construction, which is what keeps
 * "visit this site" from ever rendering as an install action.
 */
export const NativeEntrySchema = v.strictObject({
  ...CommonEntryFields,
  kind: v.literal('native'),
  entryUrl: HttpsUrlSchema,
  domains: v.pipe(v.array(DomainSchema), v.minLength(1), v.maxLength(32)),
  capabilities: LongTextSchema,
  loginRequired: v.boolean(),
  verification: VerificationSchema,
  // Null means the catalog lists the site without a claim that the site itself
  // endorses the listing. The UI must say "listed by a third-party catalog".
  ownershipEvidenceUrl: v.nullable(HttpsUrlSchema),
});
export type NativeEntry = v.InferOutput<typeof NativeEntrySchema>;

export type CatalogEntry = AdapterEntry | NativeEntry;

/**
 * A discriminated union keyed on `kind`.
 *
 * `v.variant` is used instead of `v.union` so that a record whose `kind` is unknown
 * fails with a specific message rather than by trying both branches.
 *
 * The vocabulary is injected because tags must come from a maintainer-controlled list.
 * The exported `AdapterEntrySchema` / `NativeEntrySchema` below are the same branches
 * bound to that vocabulary, so there is exactly one definition of each branch rather
 * than a permissive standalone copy plus a strict catalog copy.
 */
export function adapterEntrySchema(tagVocabulary: readonly string[]) {
  return v.strictObject({ ...AdapterEntrySchema.entries, tags: tagsSchema(tagVocabulary) });
}

export function nativeEntrySchema(tagVocabulary: readonly string[]) {
  return v.strictObject({ ...NativeEntrySchema.entries, tags: tagsSchema(tagVocabulary) });
}

export function catalogEntrySchema(tagVocabulary: readonly string[]) {
  return v.variant('kind', [adapterEntrySchema(tagVocabulary), nativeEntrySchema(tagVocabulary)]);
}

export type CatalogEntryOf = v.InferOutput<ReturnType<typeof catalogEntrySchema>>;

/** `config/site.json` — the maintainer-controlled publication configuration. */
const CommonSiteFields = {
  schemaVersion: v.literal(1),
  siteOrigin: v.nullable(SiteOriginSchema),
  supportUrl: HttpsUrlSchema,
  securityContact: ShortTextSchema,
  logRetentionDays: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(30))),
};

/**
 * The two publication modes form a strict union. Neither branch carries a Chrome
 * extension id any more: handoff uses the open `window.postMessage` bridge. Strictness
 * makes a leftover `extensionId` an unknown-field rejection rather than a silently
 * ignored extra.
 */
export const SiteConfigSchema = v.variant('mode', [
  v.strictObject({ ...CommonSiteFields, mode: v.literal('download-only') }),
  v.strictObject({
    ...CommonSiteFields,
    mode: v.literal('handoff'),
    // No extensionId: the open window.postMessage bridge discovers any compatible
    // client, including unpacked forks. Keeping this strict is what rejects a leftover
    // `extensionId` in a handoff config instead of silently ignoring it.
    extensionInstallUrl: HttpsUrlSchema,
    minHandoffExtensionVersion: VersionSchema,
    handoffContract: v.literal('marketplace-v1'),
  }),
]);
export type SiteConfig = v.InferOutput<typeof SiteConfigSchema>;
