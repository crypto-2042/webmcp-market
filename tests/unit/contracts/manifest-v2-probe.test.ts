import { describe, expect, test } from 'vitest';
import {
  hasAdapterManifestV2,
  type AdapterManifestParser,
} from '../../../packages/contracts/src/index.ts';

/**
 * The lock may point at a checkout that has not adopted `schemaVersion: 2` yet. The
 * packaging tool asks the parser directly instead of guessing from the revision, so this
 * probe must be correct in both directions. These are deliberately tiny parsers: the
 * point is the probe's own behavior, not a second manifest schema.
 */
function parserAccepting(accepted: number): AdapterManifestParser {
  return {
    parseAdapterManifest: (input: unknown) => {
      const schemaVersion =
        typeof input === 'object' && input !== null && 'schemaVersion' in input
          ? (input as { schemaVersion?: unknown }).schemaVersion
          : undefined;
      if (schemaVersion !== accepted) {
        throw new Error(`schemaVersion ${String(schemaVersion)} is not supported`);
      }
      return input;
    },
  };
}

describe('adapter manifest v2 capability probe', () => {
  test('returns true when the parser accepts schemaVersion 2', () => {
    expect(hasAdapterManifestV2(parserAccepting(2))).toBe(true);
  });

  test('returns false when the parser only accepts schemaVersion 1', () => {
    expect(hasAdapterManifestV2(parserAccepting(1))).toBe(false);
  });

  test('returns false when the parser throws for every input', () => {
    expect(
      hasAdapterManifestV2({
        parseAdapterManifest: () => {
          throw new Error('unavailable');
        },
      }),
    ).toBe(false);
  });

  test('caches the answer per parser object', () => {
    let calls = 0;
    const parser: AdapterManifestParser = {
      parseAdapterManifest: (input: unknown) => {
        calls += 1;
        return input;
      },
    };
    expect(hasAdapterManifestV2(parser)).toBe(true);
    expect(hasAdapterManifestV2(parser)).toBe(true);
    expect(calls).toBe(1);
  });
});
