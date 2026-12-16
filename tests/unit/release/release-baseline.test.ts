import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  emptyReleaseBaseline,
  mergeReleaseBaseline,
  readReleaseBaseline,
  type ReleaseBaselineError,
} from '../../../scripts/release-baseline.ts';

const digest = (character: string): string => character.repeat(64);

let root: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'release-baseline-'));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('release baseline', () => {
  test('the repository carries a valid protected baseline', async () => {
    const baseline = await readReleaseBaseline(
      join(process.cwd(), 'config', 'release-baseline.json'),
    );
    expect(baseline.schemaVersion).toBe(1);
  });

  test('an absent file is a blocking error, not an empty baseline', async () => {
    await expect(readReleaseBaseline(join(root, 'missing.json'))).rejects.toMatchObject({
      name: 'ReleaseBaselineError',
      code: 'BASELINE_MISSING',
    } satisfies Partial<ReleaseBaselineError>);
  });

  test('a malformed file is a blocking error', async () => {
    const path = join(root, 'broken.json');
    await writeFile(path, JSON.stringify({ schemaVersion: 1, packages: [] }));
    await expect(readReleaseBaseline(path)).rejects.toMatchObject({
      code: 'BASELINE_INVALID',
    });
  });

  test('adds new releases and sorts the result deterministically', () => {
    const merged = mergeReleaseBaseline(
      emptyReleaseBaseline(),
      [
        {
          adapterId: 'zeta',
          version: '1.0.0',
          packageDigest: digest('a'),
          sourceDigest: digest('b'),
        },
        {
          adapterId: 'alpha',
          version: '1.0.0',
          packageDigest: digest('c'),
          sourceDigest: digest('d'),
        },
      ],
      ['zeta@0.9.0', 'alpha@0.8.0'],
    );

    expect(Object.keys(merged.packages)).toEqual(['alpha@1.0.0', 'zeta@1.0.0']);
    expect(merged.withdrawn).toEqual(['alpha@0.8.0', 'zeta@0.9.0']);
  });

  test('refuses to overwrite an already recorded digest', () => {
    const previous = {
      schemaVersion: 1 as const,
      packages: {
        'alpha@1.0.0': { packageDigest: digest('a'), sourceDigest: digest('b') },
      },
      withdrawn: [],
    };
    expect(() =>
      mergeReleaseBaseline(
        previous,
        [
          {
            adapterId: 'alpha',
            version: '1.0.0',
            packageDigest: digest('c'),
            sourceDigest: digest('b'),
          },
        ],
        [],
      ),
    ).toThrow(/different digest/);
  });

  test('refuses to record a withdrawn version as published', () => {
    expect(() =>
      mergeReleaseBaseline(
        { schemaVersion: 1, packages: {}, withdrawn: ['alpha@1.0.0'] },
        [
          {
            adapterId: 'alpha',
            version: '1.0.0',
            packageDigest: digest('a'),
            sourceDigest: digest('b'),
          },
        ],
        [],
      ),
    ).toThrow(/withdrawn/);
  });
});
