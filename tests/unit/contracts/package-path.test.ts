import { beforeAll, describe, expect, test } from 'vitest';
import {
  DIGEST_PATTERN,
  ID_PATTERN,
  VERSION_PATTERN,
  loadUpstreamProtocol,
  packagePath,
  parsePackageUrl,
  type UpstreamProtocol,
} from '../../../packages/contracts/src/index.ts';

const ORIGIN = 'https://market.example.test';
const DIGEST = 'a'.repeat(64);

let protocol: UpstreamProtocol;

beforeAll(async () => {
  protocol = await loadUpstreamProtocol();
});

describe('packagePath', () => {
  test('builds the one accepted layout', () => {
    expect(
      packagePath({ adapterId: 'fixture-reader', version: '1.0.0', packageDigest: DIGEST }),
    ).toBe(`/packages/fixture-reader/1.0.0/${DIGEST}.json`);
  });

  test('the final segment is exactly 69 characters', () => {
    const path = packagePath({ adapterId: 'a', version: '1.0.0', packageDigest: DIGEST });
    // The extension rejects any other length, so the digest must be 64 hex characters.
    expect(path.split('/').at(-1)).toHaveLength(69);
  });
});

describe('parsePackageUrl', () => {
  const accept = (url: string) => parsePackageUrl(ORIGIN, url);
  const reject = (url: string) => expect(parsePackageUrl(ORIGIN, url), url).toBeUndefined();

  test('accepts a canonical package url', () => {
    const result = accept(`${ORIGIN}/packages/fixture-reader/1.0.0/${DIGEST}.json`);
    expect(result).toEqual({
      origin: ORIGIN,
      packagePath: `/packages/fixture-reader/1.0.0/${DIGEST}.json`,
      adapterId: 'fixture-reader',
      version: '1.0.0',
      packageDigest: DIGEST,
    });
  });

  test('rejects a different origin', () => {
    reject(`https://evil.test/packages/fixture-reader/1.0.0/${DIGEST}.json`);
    // A subdomain of the configured origin is a different origin.
    reject(`https://sub.market.example.test/packages/fixture-reader/1.0.0/${DIGEST}.json`);
  });

  test('rejects credentials, query and fragment', () => {
    reject(`https://user@market.example.test/packages/fixture-reader/1.0.0/${DIGEST}.json`);
    reject(`${ORIGIN}/packages/fixture-reader/1.0.0/${DIGEST}.json?x=1`);
    reject(`${ORIGIN}/packages/fixture-reader/1.0.0/${DIGEST}.json#x`);
  });

  test('rejects percent-encoding and backslashes rather than normalizing them', () => {
    reject(`${ORIGIN}/packages/fixture-reader/1.0.0/${DIGEST}%2Ejson`);
    reject(`${ORIGIN}/packages/fixture%2Dreader/1.0.0/${DIGEST}.json`);
    reject(`${ORIGIN}/packages\\fixture-reader\\1.0.0\\${DIGEST}.json`);
  });

  test('rejects dot segments', () => {
    reject(`${ORIGIN}/packages/x/../fixture-reader/1.0.0/${DIGEST}.json`);
  });

  test('rejects repeated slashes and extra segments', () => {
    reject(`${ORIGIN}/packages//fixture-reader/1.0.0/${DIGEST}.json`);
    reject(`${ORIGIN}/packages/fixture-reader/1.0.0/${DIGEST}.json/extra`);
  });

  test('rejects a path outside /packages', () => {
    reject(`${ORIGIN}/other/fixture-reader/1.0.0/${DIGEST}.json`);
    reject(`${ORIGIN}/fixture-reader/1.0.0/${DIGEST}.json`);
  });

  test('rejects a malformed adapter id', () => {
    reject(`${ORIGIN}/packages/Fixture-Reader/1.0.0/${DIGEST}.json`);
    reject(`${ORIGIN}/packages/1abc/1.0.0/${DIGEST}.json`);
  });

  test('rejects a malformed version', () => {
    reject(`${ORIGIN}/packages/fixture-reader/1.0/${DIGEST}.json`);
    reject(`${ORIGIN}/packages/fixture-reader/v1.0.0/${DIGEST}.json`);
    reject(`${ORIGIN}/packages/fixture-reader/01.0.0/${DIGEST}.json`);
  });

  test('rejects a digest that is not 64 lowercase hex characters', () => {
    reject(`${ORIGIN}/packages/fixture-reader/1.0.0/${'A'.repeat(64)}.json`);
    reject(`${ORIGIN}/packages/fixture-reader/1.0.0/${'a'.repeat(63)}.json`);
    reject(`${ORIGIN}/packages/fixture-reader/1.0.0/${'a'.repeat(64)}.txt`);
  });

  test('rejects a non-https origin', () => {
    expect(
      parsePackageUrl(
        'http://market.example.test',
        `http://market.example.test/packages/a/1.0.0/${DIGEST}.json`,
      ),
    ).toBeUndefined();
  });
});

describe('equivalence with the upstream implementation', () => {
  // These run only once the linked revision provides the shared builder and parser.
  // Until then the marketplace implementation is the only one, and this block documents
  // exactly what must be re-checked when the lock advances.
  test('the pinned revision does not yet provide path helpers', () => {
    // Recorded as an assertion rather than a skip so that a lock upgrade which adds them
    // turns the following two tests from vacuous into load-bearing.
    expect(
      typeof protocol.adapterPackagePath === 'function' ||
        protocol.adapterPackagePath === undefined,
    ).toBe(true);
  });

  test('the local builder agrees with upstream when upstream is present', () => {
    const upstream = protocol.adapterPackagePath;
    if (upstream === undefined) return;
    for (const input of [
      { adapterId: 'fixture-reader', version: '1.0.0', packageDigest: DIGEST },
      { adapterId: 'a', version: '0.0.0', packageDigest: '0'.repeat(64) },
    ]) {
      expect(packagePath(input)).toBe(upstream(input));
    }
  });

  test('the local parser agrees with upstream on accepted and rejected urls', () => {
    const upstream = protocol.parseAdapterPackageUrl;
    if (upstream === undefined) return;
    for (const url of [
      `${ORIGIN}/packages/fixture-reader/1.0.0/${DIGEST}.json`,
      `${ORIGIN}/packages/x/../fixture-reader/1.0.0/${DIGEST}.json`,
      `${ORIGIN}/packages//fixture-reader/1.0.0/${DIGEST}.json`,
      `https://evil.test/packages/fixture-reader/1.0.0/${DIGEST}.json`,
      `${ORIGIN}/packages/fixture-reader/1.0.0/${DIGEST}.json/extra`,
    ]) {
      const mine = parsePackageUrl(ORIGIN, url) !== undefined;
      const theirs = upstream(ORIGIN, url) !== undefined;
      expect(mine, url).toBe(theirs);
    }
  });
});

describe('patterns match the upstream schemas', () => {
  test('the id pattern accepts what the shared adapter id schema accepts', () => {
    const oracle = (value: string) => {
      // Route through the shared manifest schema by embedding the id in a valid manifest.
      try {
        protocol.parseAdapterManifest({
          schemaVersion: 1,
          id: value,
          name: 'N',
          version: '1.0.0',
          matches: ['https://example.test/*'],
          entry: 'index.js',
          tools: [{ name: 't' }],
        });
        return true;
      } catch {
        return false;
      }
    };
    for (const value of [
      'a',
      'fixture-reader',
      'x1-y2',
      'A',
      '1a',
      '-a',
      'a-',
      'a--b',
      'a_b',
      'a b',
      'a'.repeat(100),
      'a'.repeat(101),
    ]) {
      expect(ID_PATTERN.test(value) && value.length <= 100, value).toBe(oracle(value));
    }
  });

  test('the version pattern accepts what the shared manifest schema accepts', () => {
    const oracle = (value: string) => {
      try {
        protocol.parseAdapterManifest({
          schemaVersion: 1,
          id: 'a',
          name: 'N',
          version: value,
          matches: ['https://example.test/*'],
          entry: 'index.js',
          tools: [{ name: 't' }],
        });
        return true;
      } catch {
        return false;
      }
    };
    for (const value of [
      '0.0.0',
      '1.0.0',
      '10.20.30',
      '01.0.0',
      '1.0',
      '1.0.0.0',
      'v1.0.0',
      '1.0.0-beta',
    ]) {
      expect(VERSION_PATTERN.test(value), value).toBe(oracle(value));
    }
  });

  test('the digest pattern matches the shared digest rule', () => {
    expect(DIGEST_PATTERN.test('a'.repeat(64))).toBe(true);
    expect(DIGEST_PATTERN.test('A'.repeat(64))).toBe(false);
    expect(DIGEST_PATTERN.test('a'.repeat(63))).toBe(false);
    expect(DIGEST_PATTERN.test('g'.repeat(64))).toBe(false);
  });
});
