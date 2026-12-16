import * as v from 'valibot';
import {
  CategorySchema,
  DomainSchema,
  EntryIdSchema,
  HttpsUrlSchema,
  LongTextSchema,
  ShortTextSchema,
  SummarySchema,
  VersionSchema,
} from './primitives.ts';

/**
 * The public search index at `/catalog/v1/index.json`.
 *
 * Nothing here is loaded from a submission directly: every field comes from an entry
 * that already passed validation plus its recommended release. Source text, tool
 * arguments and submission metadata are deliberately absent, so the index stays small
 * and cannot leak private review material.
 */
/**
 * A tool as published in the index.
 *
 * Only the declaration — name and declared risk. Tool arguments, descriptions from the
 * package and anything else are absent: the index exists to answer "what does this
 * adapter offer", not to mirror the package.
 */
export const IndexToolSchema = v.strictObject({
  name: ShortTextSchema,
  risk: v.picklist(['READ', 'WRITE', 'CONSEQUENTIAL']),
});
export type IndexTool = v.InferOutput<typeof IndexToolSchema>;

/** A verification record, reduced to the facts a reader needs to weigh the claim. */
export const IndexVerificationSchema = v.strictObject({
  testedAt: v.string(),
  agentTabsetVersion: VersionSchema,
  chromeVersion: v.string(),
  platform: v.picklist(['macos', 'linux', 'windows']),
  evidenceUrl: HttpsUrlSchema,
});
export type IndexVerification = v.InferOutput<typeof IndexVerificationSchema>;

/**
 * The detail fields, present so the catalog can answer a detail query without fetching and
 * parsing a page.
 *
 * These are additive: everything here is already published on the entry's own page, and a
 * reader could obtain it by reading that page. What stays out is unchanged and deliberate —
 * package bytes, adapter source, review notes, submission metadata and internal ids.
 */
export const IndexDetailSchema = v.strictObject({
  recommendedVersion: v.nullable(VersionSchema),
  tools: v.array(IndexToolSchema),
  usage: v.array(v.strictObject({ title: ShortTextSchema, body: LongTextSchema })),
  supportUrl: HttpsUrlSchema,
  // Adapter-only.
  license: v.nullable(ShortTextSchema),
  sourceRepository: v.nullable(HttpsUrlSchema),
  packageBytes: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1))),
  dataUseSummary: v.nullable(LongTextSchema),
  // Native-only.
  entryUrl: v.nullable(HttpsUrlSchema),
  capabilities: v.nullable(LongTextSchema),
  loginRequired: v.nullable(v.boolean()),
  verification: v.nullable(IndexVerificationSchema),
  statusReason: v.nullable(LongTextSchema),
});
export type IndexDetail = v.InferOutput<typeof IndexDetailSchema>;

export const SearchEntrySchema = v.strictObject({
  entryId: EntryIdSchema,
  kind: v.picklist(['adapter', 'native']),
  title: ShortTextSchema,
  summary: SummarySchema,
  category: CategorySchema,
  tags: v.array(ShortTextSchema),
  domains: v.array(DomainSchema),
  status: v.picklist(['active', 'deprecated', 'withdrawn']),
  detailPath: v.pipe(v.string(), v.regex(/^\/(adapters|sites)\/[^/]+\/$/)),
  detail: IndexDetailSchema,
});
export type SearchEntry = v.InferOutput<typeof SearchEntrySchema>;

export const CatalogIndexSchema = v.strictObject({
  schemaVersion: v.literal(1),
  entries: v.array(SearchEntrySchema),
});
export type CatalogIndex = v.InferOutput<typeof CatalogIndexSchema>;

/** Stable presentation order across builds and browsers. */
export function compareCatalogTitles(
  a: { readonly title: string; readonly entryId: string },
  b: { readonly title: string; readonly entryId: string },
): number {
  if (a.title !== b.title) return a.title < b.title ? -1 : 1;
  if (a.entryId === b.entryId) return 0;
  return a.entryId < b.entryId ? -1 : 1;
}

export const MAX_INDEX_BYTES = 1024 * 1024;

export function parseCatalogIndex(value: unknown): CatalogIndex {
  return v.parse(CatalogIndexSchema, value);
}

/**
 * Serializes the index deterministically.
 *
 * Field order follows the schema definition and entries are sorted by `entryId`, so two
 * builds of the same content produce byte-identical output. No build timestamp is
 * included: it would change every build without carrying information.
 */
export function serializeCatalogIndex(entries: readonly SearchEntry[]): string {
  const sorted = [...entries].sort((a, b) =>
    a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0,
  );
  // Round-trip through the schema so a hand-built entry cannot reach the index with a
  // shape the browser will later reject.
  const payload = v.parse(CatalogIndexSchema, { schemaVersion: 1, entries: sorted });
  return JSON.stringify(payload);
}
