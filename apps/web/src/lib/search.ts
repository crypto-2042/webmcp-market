import {
  CategorySchema,
  EntryKindSchema,
  EntryStatusSchema,
  compareCatalogTitles,
} from '@webmcp-market/catalog';

/**
 * Catalog search and filtering.
 *
 * Kept as pure functions with no DOM and no React so the rules can be tested directly,
 * and so the browser and any build-time tooling apply exactly the same semantics.
 *
 * All conditions combine with AND. Within `q`, every whitespace-separated term must
 * match, and a term matches if it appears in the title, summary, any tag or any domain.
 */

export interface SearchableEntry {
  readonly entryId: string;
  readonly kind: 'adapter' | 'native';
  readonly title: string;
  readonly summary: string;
  readonly category: string;
  readonly tags: readonly string[];
  readonly domains: readonly string[];
  readonly status: 'active' | 'deprecated' | 'withdrawn';
  readonly detailPath: string;
}

export interface SearchQuery {
  readonly q: string;
  readonly kind?: 'adapter' | 'native' | undefined;
  readonly category?: string | undefined;
  readonly status?: 'active' | 'deprecated' | 'withdrawn' | undefined;
  readonly domain?: string | undefined;
}

export const MAX_QUERY_LENGTH = 200;

export const CATEGORIES = CategorySchema.options;
export const STATUSES = EntryStatusSchema.options;
export const KINDS = EntryKindSchema.options;

/**
 * Characters that render as the same thing but are different code points. Without this a
 * search for a full-width word would miss the ASCII spelling.
 */
function normalize(value: string): string {
  return value.normalize('NFKC').toLowerCase();
}

function terms(query: string): string[] {
  return normalize(query)
    .split(/\s+/)
    .filter((term) => term.length > 0);
}

/** A term matches when it appears in any searchable field of the entry. */
function matchesTerm(entry: SearchableEntry, term: string): boolean {
  if (normalize(entry.title).includes(term)) return true;
  if (normalize(entry.summary).includes(term)) return true;
  if (entry.tags.some((tag) => normalize(tag).includes(term))) return true;
  if (entry.domains.some((domain) => normalize(domain).includes(term))) return true;
  return false;
}

/**
 * Narrowing preset: the catalog lists active entries unless the user asks otherwise.
 * Kept separate from `filter` so the default is visible at the call site.
 */
export const DEFAULT_STATUS: SearchableEntry['status'] = 'active';

export function filterEntries<T extends SearchableEntry>(
  entries: readonly T[],
  query: SearchQuery,
): T[] {
  const wanted = terms(query.q);

  const result = entries.filter((entry) => {
    if (query.kind !== undefined && entry.kind !== query.kind) return false;
    if (query.category !== undefined && entry.category !== query.category) return false;
    if (query.status !== undefined && entry.status !== query.status) return false;
    // Domain is matched exactly. Including subdomains by default would silently widen the
    // result set beyond what the user asked for.
    if (query.domain !== undefined && !entry.domains.includes(query.domain)) return false;
    return wanted.every((term) => matchesTerm(entry, term));
  });

  return sortEntries(result);
}

/**
 * Stable ordering by title, then by entry id.
 *
 * Code-point comparison rather than `localeCompare`: collation depends on the ICU data
 * available at build time, which would make the generated index differ between machines
 * for identical content.
 */
export function sortEntries<T extends SearchableEntry>(entries: readonly T[]): T[] {
  return [...entries].sort(compareCatalogTitles);
}
