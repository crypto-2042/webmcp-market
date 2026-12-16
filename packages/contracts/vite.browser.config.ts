import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin, type UserConfig } from 'vite';

/**
 * The contract bundle is shipped to every page, so its size is a budget rather than a
 * preference. Exceeding it fails the build instead of quietly growing the page.
 */
const CONTRACTS_BYTE_BUDGET = 64 * 1024;

function contractBudget(): Plugin {
  return {
    name: 'contracts-byte-budget',
    generateBundle(_options, bundle) {
      const output = bundle['contracts.js'];
      if (output?.type !== 'chunk') return;
      // Byte length of the emitted, uncompressed module. The budget is on the source
      // artifact, not gzip, because that is what the build deterministically knows.
      const bytes = Buffer.byteLength(output.code, 'utf8');
      if (bytes > CONTRACTS_BYTE_BUDGET) {
        this.error(
          `contracts.js is ${bytes} bytes, over the ${CONTRACTS_BYTE_BUDGET} byte budget. ` +
            'Reduce the re-exported surface instead of raising the budget silently.',
        );
      }
    },
  };
}

interface UpstreamPaths {
  readonly checkout: string;
  readonly protocolDist: string;
  readonly domainEntry: string;
}

/**
 * Reads the paths `contracts:prepare` verified.
 *
 * Resolving these from the generated file rather than from an environment variable
 * means the bundle is always built against the checkout whose revision the lock pinned
 * and whose `dist/` was confirmed to exist.
 */
function readUpstreamPaths(repoRoot: string): UpstreamPaths {
  const path = join(repoRoot, '.generated', 'upstream-path.json');
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as UpstreamPaths;
  } catch {
    throw new Error(
      `Missing ${path}. Run \`pnpm contracts:prepare\` before building the contract bundle.`,
    );
  }
}

/**
 * The contract bundle: the shared upstream schemas, compiled for the browser.
 *
 * This is a separate build from the page bundle because the marketplace must validate a
 * handoff response with the *same* schema objects the extension runs. Re-declaring those
 * rules here would create a second validator that could accept what the extension
 * rejects.
 *
 * The `@agent-tabset/domain` alias is required, not an optimisation: the upstream
 * protocol build imports that private workspace package. The alias points to the
 * domain package entry selected by `contracts:prepare` for the same revision.
 */
export default defineConfig((): UserConfig => {
  // vite.config lives in packages/contracts, so the repository root is two levels up.
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
  const upstream = readUpstreamPaths(repoRoot);

  return {
    plugins: [contractBudget()],
    resolve: {
      alias: {
        // The generated entry either re-exports from the reviewed upstream package (real
        // build) or is a self-contained stub. Both specifiers are aliased so the same
        // config works either way. Neither upstream package has an npm presence — they
        // are private workspace packages — so the bare specifiers must be mapped to real
        // paths or the bundle fails to resolve.
        '@agent-tabset/protocol': join(upstream.protocolDist, 'index.js'),
        '@agent-tabset/domain': upstream.domainEntry,
      },
    },
    build: {
      // The contract bundle is emitted into `.generated/`, not `dist/`: it is consumed by
      // the page bundle and by tests, and it must never be published as a standalone
      // file. Keeping it out of `dist/` also means the two builds cannot clear each
      // other's output.
      outDir: join(repoRoot, '.generated', 'contracts', 'dist'),
      emptyOutDir: true,
      lib: {
        entry: join(repoRoot, '.generated', 'contracts', 'browser-entry.ts'),
        formats: ['es'],
        fileName: () => 'contracts.js',
      },
      // Every dependency is bundled. A leftover external would become a bare import the
      // page cannot resolve, failing at runtime instead of at build time.
      rollupOptions: { external: [] },
    },
  };
});
