import { CATEGORIES, KINDS, MAX_QUERY_LENGTH, STATUSES, type SearchQuery } from './search.ts';

export type { SearchQuery };

/**
 * Query-string handling.
 *
 * The parameter set is fixed and small. Anything unrecognized is dropped and the default
 * restored rather than reported: these parameters exist for sharing a link and filtering
 * locally, not as an API contract, and a stale bookmark should still show a usable page.
 *
 * Parsing and serialization are separate so the same rules apply whether the query came
 * from the address bar or is about to be written back to it.
 */

export const PARAM_ORDER = ['q', 'kind', 'category', 'status', 'domain'] as const;

export interface ParsedQuery {
  readonly query: SearchQuery;
  /** True when at least one parameter was present but rejected. */
  readonly hadInvalidValue: boolean;
}

function firstValue(params: URLSearchParams, key: string): string | undefined {
  const value = params.get(key);
  return value === null || value === '' ? undefined : value;
}

export function parseQuery(params: URLSearchParams): ParsedQuery {
  let hadInvalidValue = false;

  const rawQ = firstValue(params, 'q');
  let q = '';
  if (rawQ !== undefined) {
    if (rawQ.length > MAX_QUERY_LENGTH) {
      // An over-long value is ignored rather than truncated: silently shortening it would
      // show results the user did not ask for.
      hadInvalidValue = true;
    } else {
      q = rawQ;
    }
  }

  const kindRaw = firstValue(params, 'kind');
  let kind: SearchQuery['kind'];
  if (kindRaw !== undefined) {
    if ((KINDS as readonly string[]).includes(kindRaw)) {
      kind = kindRaw as SearchQuery['kind'];
    } else {
      hadInvalidValue = true;
    }
  }

  const categoryRaw = firstValue(params, 'category');
  let category: string | undefined;
  if (categoryRaw !== undefined) {
    if ((CATEGORIES as readonly string[]).includes(categoryRaw)) {
      category = categoryRaw;
    } else {
      hadInvalidValue = true;
    }
  }

  const statusRaw = firstValue(params, 'status');
  let status: SearchQuery['status'];
  if (statusRaw !== undefined) {
    if ((STATUSES as readonly string[]).includes(statusRaw)) {
      status = statusRaw as SearchQuery['status'];
    } else {
      hadInvalidValue = true;
    }
  }

  const domainRaw = firstValue(params, 'domain');
  const domain = domainRaw !== undefined && domainRaw.length <= 253 ? domainRaw : undefined;
  if (domainRaw !== undefined && domain === undefined) hadInvalidValue = true;

  return { query: { q, kind, category, status, domain }, hadInvalidValue };
}

/**
 * Serializes a query in a fixed parameter order, omitting empty values.
 *
 * Fixed order keeps a shared link byte-identical for the same selection, so two people
 * comparing URLs in a report are comparing the same thing.
 */
export function serializeQuery(query: SearchQuery): string {
  const params = new URLSearchParams();
  if (query.q !== '') params.set('q', query.q);
  if (query.kind !== undefined) params.set('kind', query.kind);
  if (query.category !== undefined) params.set('category', query.category);
  if (query.status !== undefined) params.set('status', query.status);
  if (query.domain !== undefined) params.set('domain', query.domain);
  return params.toString();
}

/**
 * Builds a shareable path for a query.
 *
 * Only parameters the user actually selected are written, so a link to an unfiltered view
 * stays a bare path rather than gaining a string of empty defaults.
 */
export function queryHref(pathname: string, query: SearchQuery): string {
  const search = serializeQuery(query);
  return search === '' ? pathname : `${pathname}?${search}`;
}
