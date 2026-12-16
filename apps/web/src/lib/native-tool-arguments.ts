import * as v from 'valibot';
import { EntryIdSchema } from '@webmcp-market/catalog';
import { CATEGORIES, KINDS, MAX_QUERY_LENGTH, STATUSES } from './search.ts';

/**
 * Inputs accepted by the read-only catalog tools.
 *
 * The WebMCP inputSchema is a description, not an enforced validator: a browser can pass
 * unexpected keys or values straight through to `execute`. These strict schemas are what
 * stop a mistyped filter from quietly widening the result set.
 */
export const SearchArgumentsSchema = v.strictObject({
  query: v.optional(v.pipe(v.string(), v.maxLength(MAX_QUERY_LENGTH))),
  kind: v.optional(v.picklist(KINDS)),
  category: v.optional(v.picklist(CATEGORIES)),
  status: v.optional(v.picklist(STATUSES)),
  domain: v.optional(v.pipe(v.string(), v.maxLength(253))),
  limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(50))),
});
export type SearchArguments = v.InferOutput<typeof SearchArgumentsSchema>;

export const GetArgumentsSchema = v.strictObject({
  entryId: EntryIdSchema,
});
export type GetArguments = v.InferOutput<typeof GetArgumentsSchema>;
