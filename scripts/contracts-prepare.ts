import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import {
  AGENT_TABSET_LOCK_PATH,
  type AgentTabsetLock,
  type UpstreamPaths,
  parseAgentTabsetLock,
  parseUpstreamPaths,
} from '../packages/contracts/src/index.ts';

const run = promisify(execFile);

const GENERATED_DIR = '.generated';
const PATHS_PATH = join(GENERATED_DIR, 'upstream-path.json');
const SNAPSHOT_PATH = 'packages/contracts/vendor/agent-tabset';
const SHARED_PACKAGES = ['packages/domain', 'packages/protocol'] as const;

async function git(args: readonly string[], cwd: string): Promise<string> {
  const { stdout } = await run('git', [...args], { cwd });
  return stdout.trim();
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the valibot version the upstream protocol build would actually load.
 *
 * `valibot` declares no `./package.json` export, so the version is read from the resolved
 * module file's neighbouring manifest instead of through `require.resolve` on the
 * manifest itself.
 */
async function resolveValibotFrom(checkout: string): Promise<{ version: string } | undefined> {
  const require = createRequire(join(checkout, 'packages', 'protocol', 'package.json'));
  let entry: string;
  try {
    entry = require.resolve('valibot');
  } catch {
    return undefined;
  }
  // Walk up from the resolved module to the nearest package.json.
  let dir = dirname(entry);
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(dir, 'package.json');
    if (await exists(candidate)) {
      const raw: unknown = JSON.parse(await readFile(candidate, 'utf8'));
      const name =
        typeof raw === 'object' && raw !== null && 'name' in raw ? String(raw.name) : undefined;
      const version =
        typeof raw === 'object' && raw !== null && 'version' in raw
          ? String(raw.version)
          : undefined;
      if (name === 'valibot' && version !== undefined) return { version };
      if (name !== undefined && name !== 'valibot') return undefined;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

/** Hash the snapshot inputs in code-point order, independent of the host path separator. */
export async function hashAgentTabsetSnapshot(root: string): Promise<string> {
  const files = ['tsconfig.base.json'];
  for (const dir of SHARED_PACKAGES) {
    files.push(`${dir}/package.json`, `${dir}/tsconfig.json`);
    const source = await readdir(join(root, dir, 'src'), { recursive: true, withFileTypes: true });
    for (const entry of source) {
      if (entry.isDirectory()) continue;
      const path = relative(root, join(entry.parentPath, entry.name)).split(sep).join('/');
      if (!entry.isFile()) throw new Error(`Expected a regular snapshot file: ${path}`);
      files.push(path);
    }
  }
  const hashes = await Promise.all(
    files.sort().map(async (path) => {
      const bytes = await readFile(join(root, path));
      return [path, createHash('sha256').update(bytes).digest('hex')];
    }),
  );
  return createHash('sha256').update(JSON.stringify(hashes)).digest('hex');
}

async function buildSnapshot(cwd: string, snapshot: string): Promise<void> {
  const require = createRequire(join(cwd, 'package.json'));
  const tsc = require.resolve('typescript/lib/tsc.js');
  for (const dir of SHARED_PACKAGES) {
    await rm(join(snapshot, dir, 'dist'), { recursive: true, force: true });
    execFileSync(process.execPath, [tsc, '-p', join(snapshot, dir, 'tsconfig.json')], {
      cwd,
      stdio: 'inherit',
    });
  }
}

async function verifyCheckout(checkout: string, lock: AgentTabsetLock): Promise<string[]> {
  if (!(await exists(join(checkout, '.git')))) {
    throw new Error(`AGENT_TABSET_SOURCE_DIR is not a git checkout: ${checkout}`);
  }
  const head = await git(['rev-parse', 'HEAD'], checkout);
  if (head !== lock.packageRevision) {
    throw new Error(
      `Upstream HEAD is ${head} but the lock pins ${lock.packageRevision}.\n` +
        'Check out the pinned revision, or update the lock as a reviewed change.',
    );
  }

  const dirty = await git(['status', '--porcelain', '--', 'packages/'], checkout);
  if (dirty === '') return [];
  if (process.env['AGENT_TABSET_ALLOW_DIRTY'] !== '1') {
    throw new Error(
      `Upstream checkout has local modifications under packages/:\n${dirty}\n` +
        'Commit or stash them, or set AGENT_TABSET_ALLOW_DIRTY=1 for a local-only exploration run.',
    );
  }
  return [
    'AGENT_TABSET_ALLOW_DIRTY=1: upstream packages/ is modified; dist/ may not match the lock.',
  ];
}

export interface PrepareResult {
  readonly lock: AgentTabsetLock;
  readonly paths: UpstreamPaths;
  readonly warnings: readonly string[];
}

export async function prepare(cwd: string): Promise<PrepareResult> {
  const lockRaw: unknown = JSON.parse(await readFile(join(cwd, AGENT_TABSET_LOCK_PATH), 'utf8'));
  const lock = parseAgentTabsetLock(lockRaw);
  const override = process.env['AGENT_TABSET_SOURCE_DIR']?.trim();
  const fromSnapshot = override === undefined || override === '';
  const checkout = fromSnapshot ? join(cwd, SNAPSHOT_PATH) : resolve(override);
  const warnings = fromSnapshot ? [] : await verifyCheckout(checkout, lock);
  if (fromSnapshot) {
    const digest = await hashAgentTabsetSnapshot(checkout);
    if (digest !== lock.snapshotDigest) {
      throw new Error(
        `AgentTabset snapshot digest mismatch: expected ${lock.snapshotDigest}, got ${digest}.`,
      );
    }
  }

  // The lock pins a valibot version because the page validates responses with the same
  // schema objects the extension runs. A mismatch would mean two different validators.
  //
  // The package is resolved the way Node resolves it from the protocol build rather than
  // by assuming a top-level `node_modules` path: upstream is a pnpm workspace, so the
  // dependency lives in its virtual store and a hardcoded path would be wrong.
  const resolved = await resolveValibotFrom(checkout);
  if (resolved === undefined) {
    throw new Error(
      'Could not resolve valibot from the upstream protocol package.\n' +
        'Run pnpm install --frozen-lockfile before preparing contracts.',
    );
  }
  if (resolved.version !== lock.valibotVersion) {
    throw new Error(
      `Upstream resolves valibot ${resolved.version} but the lock pins ${lock.valibotVersion}.`,
    );
  }

  if (fromSnapshot) await buildSnapshot(cwd, checkout);

  const protocolDist = join(checkout, 'packages', 'protocol', 'dist');
  const domainEntry = join(checkout, 'packages', 'domain', 'dist', 'index.js');
  for (const [label, path] of [
    ['protocol dist/index.js', join(protocolDist, 'index.js')],
    ['protocol dist/adapter.js', join(protocolDist, 'adapter.js')],
    // The browser bundle aliases the bare `@agent-tabset/domain` specifier here. Without
    // it the contract bundle cannot resolve the private workspace package at build time.
    ['domain dist/index.js', domainEntry],
  ] as const) {
    if (!(await exists(path))) {
      throw new Error(`Missing upstream build output: ${label} at ${path}`);
    }
  }

  const paths: UpstreamPaths = parseUpstreamPaths({
    schemaVersion: 1,
    checkout,
    packageRevision: lock.packageRevision,
    protocolDist,
    domainEntry,
    valibotVersion: lock.valibotVersion,
  });

  await mkdir(join(cwd, GENERATED_DIR), { recursive: true });
  await writeFile(join(cwd, PATHS_PATH), `${JSON.stringify(paths, null, 2)}\n`, 'utf8');

  return { lock, paths, warnings };
}

async function main(): Promise<void> {
  const cwd = process.cwd();
  const result = await prepare(cwd);
  for (const warning of result.warnings) process.stderr.write(`warning: ${warning}\n`);
  process.stdout.write(
    `Contracts prepared.\n  packageRevision: ${result.paths.packageRevision}\n` +
      `  handoffRevision: ${result.lock.handoffRevision ?? '(none — download-only)'}\n` +
      `  source: ${result.paths.checkout}\n`,
  );
}

// Only run when invoked directly, so tests can import `prepare` without side effects.
if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
