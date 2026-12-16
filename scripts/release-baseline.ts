import { readFile, writeFile } from 'node:fs/promises';
import * as v from 'valibot';
import { DigestSchema, ID_PATTERN, VERSION_PATTERN } from '@webmcp-market/catalog';

/**
 * The published-release baseline.
 *
 * It is source-controlled so the next checkout can compare against it, and the release
 * job commits the updated copy back after producing a release. A missing or malformed
 * baseline is a failure, never an empty first release: silently starting over would
 * disable both digest immutability and the withdrawal record.
 */
const ReleaseKeySchema = v.pipe(
  v.string(),
  v.check((value) => {
    const at = value.lastIndexOf('@');
    if (at <= 0 || at === value.length - 1) return false;
    return ID_PATTERN.test(value.slice(0, at)) && VERSION_PATTERN.test(value.slice(at + 1));
  }),
);

export const ReleaseBaselineSchema = v.strictObject({
  schemaVersion: v.literal(1),
  packages: v.pipe(
    v.record(
      ReleaseKeySchema,
      v.strictObject({
        packageDigest: DigestSchema,
        sourceDigest: DigestSchema,
      }),
    ),
  ),
  withdrawn: v.pipe(
    v.array(ReleaseKeySchema),
    v.check((values) => new Set(values).size === values.length),
  ),
});
export type ReleaseBaseline = v.InferOutput<typeof ReleaseBaselineSchema>;

export interface BaselinePackage {
  readonly adapterId: string;
  readonly version: string;
  readonly packageDigest: string;
  readonly sourceDigest: string;
}

export type ReleaseBaselineErrorCode = 'BASELINE_MISSING' | 'BASELINE_INVALID';

export class ReleaseBaselineError extends Error {
  readonly code: ReleaseBaselineErrorCode;

  constructor(code: ReleaseBaselineErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ReleaseBaselineError';
    this.code = code;
  }
}

export function emptyReleaseBaseline(): ReleaseBaseline {
  return { schemaVersion: 1, packages: {}, withdrawn: [] };
}

function releaseKey(adapterId: string, version: string): string {
  return `${adapterId}@${version}`;
}

function compareCodePoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Adds this build's releases to the previous baseline.
 *
 * Existing entries are never overwritten. The caller already ran the immutable-digest
 * check; this guard also stops a direct `release:manifest` invocation from quietly
 * laundering a changed digest into the baseline.
 */
export function mergeReleaseBaseline(
  previous: ReleaseBaseline,
  packages: readonly BaselinePackage[],
  withdrawn: readonly string[],
): ReleaseBaseline {
  const nextPackages: Record<string, { packageDigest: string; sourceDigest: string }> = {
    ...previous.packages,
  };
  const nextWithdrawn = new Set(previous.withdrawn);

  for (const key of withdrawn) {
    nextWithdrawn.add(key);
  }

  for (const item of packages) {
    const key = releaseKey(item.adapterId, item.version);
    if (nextWithdrawn.has(key)) {
      throw new Error(`${key} is recorded as withdrawn and cannot be recorded as published`);
    }
    const existing = nextPackages[key];
    if (
      existing !== undefined &&
      (existing.packageDigest !== item.packageDigest || existing.sourceDigest !== item.sourceDigest)
    ) {
      throw new Error(
        `${key} already has a different digest in the release baseline; publish a new version`,
      );
    }
    nextPackages[key] = {
      packageDigest: item.packageDigest,
      sourceDigest: item.sourceDigest,
    };
  }

  const baseline = {
    schemaVersion: 1 as const,
    packages: Object.fromEntries(
      Object.entries(nextPackages).sort(([a], [b]) => compareCodePoints(a, b)),
    ),
    withdrawn: [...nextWithdrawn].sort(compareCodePoints),
  };
  return v.parse(ReleaseBaselineSchema, baseline);
}

/** Reads and validates the baseline; absent and malformed files are distinct failures. */
export async function readReleaseBaseline(path: string): Promise<ReleaseBaseline> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    const code =
      error instanceof Error && 'code' in error && error.code === 'ENOENT'
        ? 'BASELINE_MISSING'
        : 'BASELINE_INVALID';
    throw new ReleaseBaselineError(
      code,
      `Release baseline ${path} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new ReleaseBaselineError(
      'BASELINE_INVALID',
      `Release baseline ${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const parsed = v.safeParse(ReleaseBaselineSchema, raw);
  if (!parsed.success) {
    throw new ReleaseBaselineError(
      'BASELINE_INVALID',
      `Release baseline ${path} is invalid: ${v.summarize(parsed.issues)}`,
    );
  }
  return parsed.output;
}

export async function writeReleaseBaseline(path: string, baseline: ReleaseBaseline): Promise<void> {
  await writeFile(path, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
}
