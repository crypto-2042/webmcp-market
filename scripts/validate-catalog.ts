import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as v from 'valibot';
import { loadCatalog } from './catalog-loader.ts';
import { loadUpstreamProtocol } from '../packages/contracts/src/index.ts';

/**
 * The maintainer-controlled tag vocabulary and the catalog's content root.
 * Kept in `config/` so a contribution pull request cannot widen the tag list.
 */
const TAGS_PATH = 'config/tags.json';
const TagsSchema = v.strictObject({
  schemaVersion: v.literal(1),
  tags: v.pipe(
    v.array(v.pipe(v.string(), v.minLength(1), v.maxLength(200))),
    v.check((values) => new Set(values).size === values.length),
  ),
});

interface Cli {
  readonly contentDir: string;
  readonly generatedDir: string;
}

function parseArgs(argv: readonly string[]): Cli {
  let contentDir = 'content';
  let generatedDir = '.generated';
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--content-dir') {
      contentDir = argv[index + 1] ?? contentDir;
      index += 1;
    } else if (arg === '--generated-dir') {
      generatedDir = argv[index + 1] ?? generatedDir;
      index += 1;
    } else if (arg !== undefined) {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { contentDir: resolve(contentDir), generatedDir: resolve(generatedDir) };
}

async function main(): Promise<void> {
  const cwd = process.cwd();
  const cli = parseArgs(process.argv.slice(2));

  const tagsRaw: unknown = JSON.parse(await readFile(resolve(cwd, TAGS_PATH), 'utf8'));
  const tags = v.parse(TagsSchema, tagsRaw);

  const protocol = await loadUpstreamProtocol(cli.generatedDir);

  const catalog = await loadCatalog({
    contentDir: cli.contentDir,
    tagVocabulary: tags.tags,
    protocol,
    // A single "now" for the whole run so `publishedAt` checks are consistent between
    // records and reproducible within a build.
    buildTime: new Date(),
  });

  if (catalog.issues.length > 0) {
    process.stderr.write(`Catalog validation failed with ${catalog.issues.length} issue(s):\n`);
    for (const item of catalog.issues) {
      process.stderr.write(`  [${item.code}] ${item.path}: ${item.detail}\n`);
    }
    process.exitCode = 1;
    return;
  }

  process.stdout.write(
    `Catalog valid: ${catalog.entries.length} entries, ` +
      `${catalog.publishers.length} publishers, ${catalog.releases.length} releases.\n`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
