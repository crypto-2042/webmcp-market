import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Builds the two fixture sites used by the Playwright projects.
 *
 * They are internal test artifacts: the download-only fixture and the handoff fixture.
 * Both read `tests/fixtures/catalog`, never `content/`. This replaces the former
 * build:fixture / build:fixtures package scripts so the public command surface stays
 * small; `pnpm test:e2e` and `pnpm test:integration` call it automatically.
 */

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(MODULE_DIR, '..');

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function run(command: string, args: readonly string[]): void {
  execFileSync(command, [...args], { cwd: REPO_ROOT, stdio: 'inherit' });
}

function pnpm(args: readonly string[]): void {
  run(process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', args);
}

function generate(args: readonly string[]): void {
  run(process.execPath, ['scripts/generate.ts', ...args]);
}

function main(): void {
  const vite = ['exec', 'vite', 'build', '--config', 'apps/web/vite.config.ts', '--emptyOutDir'];

  pnpm([...vite, '--outDir', '.generated/sites/fixture']);
  generate([
    '--content-dir',
    'tests/fixtures/catalog',
    '--out-dir',
    '.generated/sites/fixture',
    '--assets-dir',
    '.generated/sites/fixture',
  ]);

  pnpm([...vite, '--outDir', '.generated/sites/fixture-handoff']);
  generate([
    '--content-dir',
    'tests/fixtures/catalog',
    '--out-dir',
    '.generated/sites/fixture-handoff',
    '--assets-dir',
    '.generated/sites/fixture-handoff',
    '--site-config',
    'tests/fixtures/site.handoff.json',
  ]);
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error: unknown) {
    process.stderr.write(`${messageOf(error)}\n`);
    process.exitCode = 1;
  }
}
