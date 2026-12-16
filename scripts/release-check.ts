import { resolve } from 'node:path';
import { runReleaseCheck } from './release-check-lib.ts';

/**
 * `check:release` — the pre-publication gate.
 *
 * Separate from `build` on purpose: a local development build uses placeholder values and
 * must keep working, while a release build has to satisfy every rule here. The CI release
 * job runs this after `build`, and a non-zero exit blocks the deploy.
 *
 * Fixture identifiers are read from the test catalogs rather than hardcoded, so
 * renaming a fixture cannot quietly defeat the leakage check.
 */

function argValue(argv: readonly string[], name: string, fallback: string): string {
  const index = argv.indexOf(name);
  const value = index === -1 ? undefined : argv[index + 1];
  return value ?? fallback;
}

/** Entry ids present in the fixtures, used to detect a mis-pointed build. */
async function fixtureEntryIds(dir: string): Promise<string[]> {
  const { readdir, readFile } = await import('node:fs/promises');
  try {
    const names = await readdir(dir);
    const ids: string[] = [];
    for (const name of names.filter((entry) => entry.endsWith('.json'))) {
      const raw: unknown = JSON.parse(await readFile(resolve(dir, name), 'utf8'));
      if (
        typeof raw === 'object' &&
        raw !== null &&
        'entryId' in raw &&
        typeof raw.entryId === 'string'
      ) {
        ids.push(raw.entryId);
      }
    }
    return ids;
  } catch {
    return [];
  }
}

const cwd = process.cwd();
const argv = process.argv.slice(2);
const fixtureIds = await Promise.all([
  fixtureEntryIds(resolve(cwd, 'tests', 'fixtures', 'catalog', 'entries')),
  fixtureEntryIds(resolve(cwd, 'tests', 'fixtures', 'catalog-v2', 'entries')),
]);

const findings = await runReleaseCheck({
  cwd,
  outDir: resolve(argValue(argv, '--out-dir', 'dist')),
  contentDir: resolve(argValue(argv, '--content-dir', 'content')),
  generatedDir: resolve(argValue(argv, '--generated-dir', '.generated')),
  // The baseline records what has already been published. It is tracked and protected;
  // a missing file blocks the release instead of silently restarting the record.
  baselinePath: resolve(argValue(argv, '--baseline', 'config/release-baseline.json')),
  siteConfigPath: resolve(argValue(argv, '--site-config', 'config/site.json')),
  fixtureIds: fixtureIds.flat(),
});

if (findings.length > 0) {
  process.stderr.write(`Release check failed with ${findings.length} finding(s):\n`);
  for (const finding of findings) {
    process.stderr.write(`  [${finding.code}] ${finding.detail}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write('Release check passed: no blocking findings.\n');
}
