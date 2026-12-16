import { safeParse } from './contracts.ts';
import { CatalogIndexSchema, type CatalogIndex, type SearchEntry } from '@webmcp-market/catalog';
import { CATEGORIES, KINDS, STATUSES, filterEntries, sortEntries } from './search.ts';
import { currentModelContext, registerModelTool } from './model-context.ts';
import { GetArgumentsSchema, SearchArgumentsSchema } from './native-tool-arguments.ts';

/**
 * The marketplace as a native WebMCP site.
 *
 * Two read-only tools let an agent search this catalog and read one entry's detail without
 * fetching and parsing HTML:
 *
 *   search_webmcp   find entries by free text and filters
 *   get_webmcp      read one entry's published detail
 *
 * Adapter detail pages additionally register the page-scoped `open_target_site` action
 * tool in `site-action-tools.ts`. It is deliberately separate: these two remain read-only.
 *
 * Design constraints, all of which follow from the project's own rules:
 *
 * - Both tools are READ and touch only this origin. They read the same catalog index the
 *   page already loads, so the tool result and the page can never disagree.
 * - Nothing here observes the reader. No installation state, no history, no identifiers:
 *   the tools answer questions about the catalog, and the catalog is public data.
 * - The registration is best-effort. `document.modelContext` exists only in a secure
 *   context in a browser that ships WebMCP, so absence is normal and must not break the
 *   page for everyone else.
 */

/** Share one in-flight request and keep the first successfully validated index. */
let indexPromise: Promise<CatalogIndex | undefined> | undefined;

async function loadIndex(): Promise<CatalogIndex | undefined> {
  const pending = (indexPromise ??= (async () => {
    try {
      const response = await fetch('/catalog/v1/index.json', {
        credentials: 'omit',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return undefined;
      const parsed = safeParse(CatalogIndexSchema, await response.json());
      return parsed.success ? parsed.output : undefined;
    } catch {
      return undefined;
    }
  })());
  const index = await pending;
  if (index === undefined && indexPromise === pending) indexPromise = undefined;
  return index;
}

/** The search result shape. Kept flat so a model can read it without traversal. */
function searchResult(entry: SearchEntry) {
  return {
    entryId: entry.entryId,
    kind: entry.kind,
    title: entry.title,
    summary: entry.summary,
    category: entry.category,
    tags: entry.tags,
    domains: entry.domains,
    status: entry.status,
    detailPath: entry.detailPath,
    recommendedVersion: entry.detail.recommendedVersion,
    tools: entry.detail.tools.map((tool) => `${tool.name} (${tool.risk})`),
  };
}

interface ToolResult {
  readonly ok: boolean;
  readonly reason?: string;
  readonly detail?: string;
  readonly [key: string]: unknown;
}

/**
 * Registers the tools when the browser supports WebMCP.
 *
 * Returns whether registration happened, so a caller (or a test) can tell the difference
 * between "registered" and "this browser does not have the API".
 */
export function registerMarketplaceTools(): boolean {
  const context = currentModelContext();
  if (context === undefined) return false;

  // Accessed through the shared helper, which keeps the context as the receiver: the
  // WebMCP methods are brand-checked and throw "Illegal invocation" if `this` is lost.
  registerModelTool(context, {
    name: 'search_webmcp',
    description:
      'Search this WebMCP marketplace catalog for AgentTabset adapters and native WebMCP ' +
      'sites. Returns matching entries with their domains, status and declared tools. ' +
      'Use it to find an adapter for a website, or to discover which sites expose WebMCP.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          maxLength: 200,
          description:
            'Free text. Every whitespace-separated term must match the title, summary, ' +
            'tags or domains. Empty returns everything that matches the filters.',
        },
        kind: {
          type: 'string',
          enum: KINDS,
          description: 'Restrict to installable adapters or to native WebMCP sites.',
        },
        category: {
          type: 'string',
          enum: CATEGORIES,
        },
        status: { type: 'string', enum: STATUSES },
        domain: {
          type: 'string',
          maxLength: 253,
          description: 'Exact host match, e.g. "github.com". Subdomains are not included.',
        },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Defaults to 20.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    async execute(args: Record<string, unknown>): Promise<ToolResult> {
      const parsed = safeParse(SearchArgumentsSchema, args);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'invalid_arguments',
          detail: 'Provide only the documented search fields with valid values.',
        };
      }

      const index = await loadIndex();
      if (index === undefined) {
        return {
          ok: false,
          reason: 'catalog_unavailable',
          detail: 'The catalog index could not be read.',
        };
      }

      const limit = parsed.output.limit ?? 20;
      const query = parsed.output.query ?? '';
      // The status filter is left undefined rather than defaulted to active: a caller
      // asking "does this exist" should learn that a withdrawn entry exists, and only a
      // caller asking for usable entries should be filtered.
      const matched = filterEntries(index.entries, {
        q: query,
        kind: parsed.output.kind,
        category: parsed.output.category,
        status: parsed.output.status,
        domain:
          parsed.output.domain === undefined || parsed.output.domain === ''
            ? undefined
            : parsed.output.domain,
      });

      const selected = matched.slice(0, limit);

      return {
        ok: true,
        query,
        totalMatched: matched.length,
        count: selected.length,
        entries: selected.map(searchResult),
      };
    },
  });

  registerModelTool(context, {
    name: 'get_webmcp',
    description:
      'Read one WebMCP marketplace catalog entry by its entryId, including its usage ' +
      'steps, declared tools with risk levels, license, target domains and verification ' +
      'record. Use it after search_webmcp to decide whether to install an adapter.',
    inputSchema: {
      type: 'object',
      properties: {
        entryId: {
          type: 'string',
          description: 'The entryId returned by search_webmcp, e.g. "github-search".',
        },
      },
      required: ['entryId'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
    async execute(args: Record<string, unknown>): Promise<ToolResult> {
      const parsed = safeParse(GetArgumentsSchema, args);
      if (!parsed.success) {
        return {
          ok: false,
          reason: 'invalid_arguments',
          detail:
            'Provide only entryId, using a lowercase hyphenated identifier such as "github-search".',
        };
      }
      const entryId = parsed.output.entryId;

      const index = await loadIndex();
      if (index === undefined) {
        return {
          ok: false,
          reason: 'catalog_unavailable',
          detail: 'The catalog index could not be read.',
        };
      }

      const entry = index.entries.find((candidate) => candidate.entryId === entryId);
      if (entry === undefined) {
        // Distinguishing "not listed" from "no data" matters: the first is an answer.
        return {
          ok: false,
          reason: 'not_found',
          detail: `No catalog entry with entryId "${entryId}".`,
        };
      }

      return {
        ok: true,
        entryId: entry.entryId,
        kind: entry.kind,
        title: entry.title,
        summary: entry.summary,
        category: entry.category,
        tags: entry.tags,
        status: entry.status,
        statusReason: entry.detail.statusReason,
        domains: entry.domains,
        detailPath: entry.detailPath,
        recommendedVersion: entry.detail.recommendedVersion,
        tools: entry.detail.tools,
        usage: entry.detail.usage,
        supportUrl: entry.detail.supportUrl,
        license: entry.detail.license,
        sourceRepository: entry.detail.sourceRepository,
        packageBytes: entry.detail.packageBytes,
        dataUseSummary: entry.detail.dataUseSummary,
        entryUrl: entry.detail.entryUrl,
        capabilities: entry.detail.capabilities,
        loginRequired: entry.detail.loginRequired,
        verification: entry.detail.verification,
      };
    },
  });

  return true;
}

/** Exported for tests: the sorted catalog, exactly as the tools would see it. */
export async function catalogForTools(): Promise<readonly SearchEntry[]> {
  const index = await loadIndex();
  if (index === undefined) return [];
  return sortEntries(index.entries);
}
