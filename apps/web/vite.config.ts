import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Resolves the private upstream packages the contract entry imports.
 *
 * `@agent-tabset/protocol` and `@agent-tabset/domain` are private workspace packages with
 * no npm presence, so the bundler cannot resolve them by name. They are mapped to the
 * reviewed checkout that `contracts:prepare` verified. Without this the page bundle fails
 * on the generated contract entry the moment a real (non-stub) revision is pinned.
 */
function upstreamAliases(repoRoot: string) {
  try {
    const paths = JSON.parse(
      readFileSync(join(repoRoot, '.generated/upstream-path.json'), 'utf8'),
    ) as {
      protocolDist: string;
      domainEntry: string;
    };
    return {
      '@agent-tabset/protocol': join(paths.protocolDist, 'index.js'),
      '@agent-tabset/domain': paths.domainEntry,
    };
  } catch {
    // A stub contract entry is self-contained, so these are unnecessary before the first
    // `contracts:prepare`.
    return {};
  }
}

/**
 * The page bundle.
 *
 * `manifest: true` is required, not optional: the generator reads the real hashed asset
 * names out of the manifest instead of guessing them, so a renamed or split chunk cannot
 * produce a page that references a file that does not exist.
 *
 * The build command clears its selected output before the generator adds HTML and packages.
 */
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig({
  plugins: [react()],
  // Vite resolves `root` (and therefore a relative `outDir`) against the config file's
  // directory. Pinning it to the repository root keeps every path below unambiguous,
  // including the generated-agent output.
  root: repoRoot,
  resolve: { alias: upstreamAliases(repoRoot) },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    manifest: true,
    rollupOptions: {
      input: { main: fileURLToPath(new URL('./src/main.tsx', import.meta.url)) },
    },
  },
});
