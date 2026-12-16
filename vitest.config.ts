import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

/**
 * Resolves the private upstream packages the way the browser bundle does.
 *
 * `@agent-tabset/protocol` and `@agent-tabset/domain` are private workspace packages with
 * no npm presence, so Node cannot resolve them by name. The Vite build aliases them to the
 * reviewed checkout; tests need the same mapping or the generated contract entry fails to
 * import.
 */
function upstreamAliases(): Record<string, string> {
  try {
    const paths = JSON.parse(
      readFileSync(join(process.cwd(), '.generated', 'upstream-path.json'), 'utf8'),
    ) as { protocolDist: string; domainEntry: string };
    return {
      '@agent-tabset/protocol': join(paths.protocolDist, 'index.js'),
      '@agent-tabset/domain': paths.domainEntry,
    };
  } catch {
    // Without a prepared checkout the stub contract entry is self-contained, so these
    // aliases are unnecessary.
    return {};
  }
}

export default defineConfig({
  resolve: { alias: upstreamAliases() },
  test: {
    projects: [
      {
        test: {
          name: 'catalog',
          root: '.',
          environment: 'node',
          include: ['tests/unit/catalog/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'release',
          root: '.',
          environment: 'node',
          include: ['tests/unit/release/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'generator',
          root: '.',
          environment: 'node',
          include: ['tests/unit/generator/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'web',
          root: '.',
          environment: 'node',
          include: ['tests/unit/web/**/*.test.ts'],
        },
      },
      {
        test: {
          name: 'contracts',
          root: '.',
          environment: 'node',
          include: ['tests/unit/contracts/**/*.test.ts'],
        },
      },
    ],
  },
});
