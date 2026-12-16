# Native WebMCP tools

In a secure context with WebMCP support, the site registers tools through `document.modelContext`. Catalog queries and site actions register independently. Pages and downloads remain available if either registration fails.

## Read the catalog

Both [catalog tools](../apps/web/src/lib/marketplace-tools.ts) declare `readOnlyHint: true`. They fetch the same-origin public index at `/catalog/v1/index.json` without credentials. Both languages share the index and its default detail links.

| Tool            | Input and result                                                                                                                                                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_webmcp` | Accepts optional `query`, `kind`, `category`, `status`, `domain` and `limit`. Domain matching is exact. Results are sorted by title before applying the limit of 1–50, which defaults to 20. Returns the total match count and entry summaries. |
| `get_webmcp`    | Accepts only an `entryId` from search results. Returns public details including usage steps and tool risks. Unknown IDs return a structured error.                                                                                              |

To find up to five active adapters, call `search_webmcp` with `{"kind":"adapter","status":"active","limit":5}`. An empty catalog returns zero matches. The index excludes package bytes, source code, review records, submission metadata and user state.

## Activate a site link

[open_target_site](../apps/web/src/lib/site-action-tools.ts) declares `readOnlyHint: false`. It appears only on adapter detail pages with generated site links. Omit `site` to select the first origin or pass an exact origin from the tool schema. The tool rechecks the link before activating it.

A result with `status: "click_dispatched"` and `opened: "unconfirmed"` means the page dispatched a click. The browser may block the new tab. If no tab appears, ask the user to follow the link manually. Avoid automatic retries. The action never queries extension or installation state.

## Verify behavior

The [browser suite](../tests/e2e/native-tools.spec.ts) covers queries, invalid inputs, registration scope, target selection and pop-up handling. See the [runbook](deployment-runbook.md#verification) for browser setup and real extension testing.
