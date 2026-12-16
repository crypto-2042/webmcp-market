import * as v from 'valibot';
import { describe, expect, test } from 'vitest';
import {
  GetArgumentsSchema,
  SearchArgumentsSchema,
} from '../../../apps/web/src/lib/native-tool-arguments.ts';

describe('native catalog tool arguments', () => {
  test('accept a valid search and preserve optional fields', () => {
    const parsed = v.parse(SearchArgumentsSchema, {
      query: 'fixture',
      kind: 'native',
      status: 'active',
      limit: 10,
    });
    expect(parsed).toMatchObject({ query: 'fixture', kind: 'native', status: 'active', limit: 10 });
  });

  test('reject an unknown enum instead of ignoring the filter', () => {
    expect(v.safeParse(SearchArgumentsSchema, { kind: 'not-a-kind' }).success).toBe(false);
  });

  test('reject a wrong query type instead of treating it as an empty query', () => {
    expect(v.safeParse(SearchArgumentsSchema, { query: { text: 'fixture' } }).success).toBe(false);
  });

  test('reject unknown fields and out-of-range limits', () => {
    expect(v.safeParse(SearchArgumentsSchema, { extra: true }).success).toBe(false);
    expect(v.safeParse(SearchArgumentsSchema, { limit: 999 }).success).toBe(false);
  });

  test('require exactly a valid entryId for detail lookup', () => {
    expect(v.safeParse(GetArgumentsSchema, { entryId: 'fixture-reader' }).success).toBe(true);
    expect(v.safeParse(GetArgumentsSchema, { entryId: 'Not Valid' }).success).toBe(false);
    expect(
      v.safeParse(GetArgumentsSchema, { entryId: 'fixture-reader', extra: true }).success,
    ).toBe(false);
  });
});
