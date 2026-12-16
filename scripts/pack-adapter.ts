import { mkdir, open, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  hasAdapterManifestV3,
  loadUpstreamProtocol,
  missingV3Exports,
  type UpstreamProtocol,
} from '../packages/contracts/src/index.ts';
import { resolveSigningKeyPath, signAdapterPackage } from './adapter-signing.ts';
import { prepare } from './contracts-prepare.ts';

/**
 * Packs one reviewed adapter source into the single-file bundle the extension accepts.
 *
 * The market deliberately does not keep a second adapter schema or serializer. This
 * command loads the protocol from the pinned AgentTabset snapshot (`packages/contracts`)
 * and calls its `parseAdapterBundle` / `serializeAdapterBundle`, so for the pinned
 * revision its canonical bytes match what the upstream `adapter:pack` command produces.
 *
 * No AgentTabset checkout is needed. If `.generated/upstream-path.json` is missing or
 * stale, the pinned snapshot is prepared first.
 *
 * Source is read as text and passed to the schema. It is never evaluated, imported or
 * executed.
 */

const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_SOURCE_BYTES = 256 * 1024;
const PACKAGE_MODE = 0o600;

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(MODULE_DIR, '..');

const USAGE = `Usage: pnpm adapter:pack <adapter.json> <index.js> <output.json>

Validates the manifest and source with the pinned AgentTabset contract and writes one
canonical { manifest, source } package. The source is never executed. The output path
must not exist.
`;

export interface PackAdapterOptions {
  readonly manifestPath: string;
  readonly sourcePath: string;
  readonly outPath: string;
  /** Repository root containing `packages/contracts`; defaults to this checkout. */
  readonly repoRoot?: string;
  /** Preloaded contract, for tests and callers that already prepared it. */
  readonly protocol?: UpstreamProtocol;
  /**
   * Optional path to an Ed25519 private key PEM. Defaults to the environment variable
   * `AGENT_TABSET_SIGNING_KEY`; the key never enters the package.
   */
  readonly signingKeyPath?: string | undefined;
}

export interface PackedAdapter {
  readonly outPath: string;
  readonly adapterId: string;
  readonly version: string;
  readonly packageBytes: number;
  readonly sourceDigest: string;
  readonly packageDigest: string;
  /** The shared-schema normalized manifest, for build-time reporting. */
  readonly manifest: unknown;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hasCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  );
}

/** Reads at most `limit` bytes, without trusting a possibly changing file size. */
async function readBounded(path: string, limit: number, label: string): Promise<Uint8Array> {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error(`${label} is not a regular file: ${path}`);

    const buffer = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > limit) {
      throw new Error(`${label} exceeds the ${limit}-byte limit: ${path}`);
    }
    return buffer.subarray(0, length);
  } finally {
    await file.close();
  }
}

function decodeUtf8(bytes: Uint8Array, label: string, path: string): string {
  try {
    // `ignoreBOM: true` keeps a BOM in the decoded source. Upstream packaging does the
    // same, so source digests bind the exact reviewed text rather than a stripped copy.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`${label} must be valid UTF-8: ${path}`);
  }
}

function parseManifest(text: string, path: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${path} is not valid JSON: ${messageOf(error)}`);
  }
}

function bundleManifest(bundle: unknown): unknown {
  if (typeof bundle !== 'object' || bundle === null || !('manifest' in bundle)) {
    throw new Error('Parsed adapter bundle is missing its manifest.');
  }
  return bundle.manifest;
}

function identityOf(manifest: unknown): { readonly id: string; readonly version: string } {
  if (typeof manifest !== 'object' || manifest === null) {
    throw new Error('Parsed adapter manifest is not an object.');
  }
  const record = manifest as Record<string, unknown>;
  const id = record['id'];
  const version = record['version'];
  if (typeof id !== 'string' || typeof version !== 'string') {
    throw new Error('Parsed adapter manifest is missing id or version.');
  }
  return { id, version };
}

/**
 * Loads the pinned contract, preparing the vendored snapshot on first use.
 *
 * A missing `.generated/upstream-path.json` is normal on a fresh checkout. A stale path
 * (for example after moving the repository) fails the same way, so one prepare attempt is
 * enough to recover both cases.
 */
export async function loadPinnedProtocol(repoRoot: string = REPO_ROOT): Promise<UpstreamProtocol> {
  const generatedDir = resolve(repoRoot, '.generated');
  try {
    return await loadUpstreamProtocol(generatedDir);
  } catch (error) {
    process.stderr.write('Pinned contracts are not prepared; preparing the snapshot...\n');
    try {
      const prepared = await prepare(repoRoot);
      for (const warning of prepared.warnings) process.stderr.write(`warning: ${warning}\n`);
    } catch (prepareError) {
      throw new Error(`Could not prepare pinned contracts: ${messageOf(prepareError)}`, {
        cause: prepareError,
      });
    }
    try {
      return await loadUpstreamProtocol(generatedDir);
    } catch (retryError) {
      throw new Error(
        `Pinned contracts could not be loaded after preparation: ${messageOf(retryError)}`,
        { cause: error },
      );
    }
  }
}

export async function packAdapter(options: PackAdapterOptions): Promise<PackedAdapter> {
  const protocol = options.protocol ?? (await loadPinnedProtocol(options.repoRoot ?? REPO_ROOT));
  const manifestPath = resolve(options.manifestPath);
  const sourcePath = resolve(options.sourcePath);
  const outPath = resolve(options.outPath);

  if (!hasAdapterManifestV3(protocol)) {
    throw new Error(
      'The pinned AgentTabset contract does not support schemaVersion 3 manifests. ' +
        'Update packages/contracts/agent-tabset.lock.json to a V3 revision and prepare it.',
    );
  }
  const missing = missingV3Exports(protocol);
  if (missing.length > 0) {
    throw new Error(
      `The pinned AgentTabset contract is missing V3 exports: ${missing.join(', ')}. ` +
        'Refusing to pack without the shared V3 surface.',
    );
  }

  const manifestText = decodeUtf8(
    await readBounded(manifestPath, MAX_MANIFEST_BYTES, 'adapter.json'),
    'adapter.json',
    manifestPath,
  );
  const source = decodeUtf8(
    await readBounded(sourcePath, MAX_SOURCE_BYTES, 'index.js'),
    'index.js',
    sourcePath,
  );
  const manifestInput = parseManifest(manifestText, manifestPath);

  let parsed: unknown;
  try {
    parsed = protocol.parseAdapterBundle(JSON.stringify({ manifest: manifestInput, source }));
  } catch (error) {
    throw new Error(`Adapter package is invalid: ${messageOf(error)}`, { cause: error });
  }

  const signingKeyPath = resolveSigningKeyPath(options.signingKeyPath);
  const signable =
    signingKeyPath === undefined
      ? parsed
      : await signAdapterPackage(parsed, protocol, signingKeyPath);
  const canonical = protocol.serializeAdapterBundle(signable);
  // Re-parse the exact bytes that will be written, so the reported identity, length and
  // both digests describe the final artifact rather than an earlier object.
  const finalPackage = protocol.parseAdapterBundle(canonical);
  const finalCanonical = protocol.serializeAdapterBundle(finalPackage);
  if (finalCanonical !== canonical) {
    throw new Error('Adapter package is not canonical after re-parsing its serialized bytes.');
  }
  const manifest = protocol.parseAdapterManifest(bundleManifest(finalPackage));
  const identity = identityOf(manifest);
  const digests = await protocol.adapterDigests(finalPackage);
  const packageBytes = Buffer.byteLength(canonical, 'utf8');

  await mkdir(dirname(outPath), { recursive: true });
  try {
    await writeFile(outPath, canonical, { flag: 'wx', mode: PACKAGE_MODE });
  } catch (error) {
    if (hasCode(error, 'EEXIST')) {
      throw new Error(`Output already exists; refusing to overwrite: ${outPath}`, {
        cause: error,
      });
    }
    throw error;
  }

  return {
    outPath,
    adapterId: identity.id,
    version: identity.version,
    packageBytes,
    sourceDigest: digests.sourceDigest,
    packageDigest: digests.packageDigest,
    manifest,
  };
}

interface CliArguments {
  readonly manifestPath: string;
  readonly sourcePath: string;
  readonly outPath: string;
}

function parseArgs(argv: readonly string[]): CliArguments | undefined {
  if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) return undefined;
  if (argv.length !== 3) throw new Error(USAGE);

  const [manifestPath, sourcePath, outPath] = argv;
  if (manifestPath === undefined || sourcePath === undefined || outPath === undefined) {
    throw new Error(USAGE);
  }
  return {
    manifestPath: resolve(manifestPath),
    sourcePath: resolve(sourcePath),
    outPath: resolve(outPath),
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args === undefined) {
    process.stdout.write(USAGE);
    return;
  }

  const result = await packAdapter(args);
  process.stdout.write(
    `Packed ${result.adapterId}@${result.version}\n` +
      `  package: ${result.outPath}\n` +
      `  bytes:   ${result.packageBytes}\n` +
      `  digest:  ${result.packageDigest}\n` +
      `  source:  ${result.sourceDigest}\n`,
  );
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error: unknown) => {
    process.stderr.write(`${messageOf(error)}\n`);
    process.exitCode = 1;
  });
}
