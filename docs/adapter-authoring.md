# Author and submit an adapter

An AgentTabset adapter exposes tools on pages owned by a Task. Use manifest V3 for new adapters. The market validates packages with the [pinned AgentTabset 2.4.0 contract](../packages/contracts/README.md). Existing V1 and V2 packages keep their original bytes and digests.

If a site already exposes tools through `document.modelContext`, submit a native entry with its URL, domains and verification evidence. Native entries need no adapter package or release record. See [native WebMCP tools](native-webmcp.md).

## Define scope and risk

Start with the [template](../adapters/_template/README.md). Use one exact HTTP or HTTPS origin per adapter. Include any non-default port and omit credentials, paths, query strings, fragments and trailing slashes.

Declare `domRead`, `domWrite`, `network`, `openTabs` and `storage`. List up to 32 canonical network origins. Reviewers compare these declarations with the source and actual browser grants. Chrome host permissions can cover every port on a host. Browser pop-up permissions and site login requirements apply separately.

Each package declares 1–100 uniquely named tools. Each tool requires a description and an object `inputSchema`. Optional fields include `title`, `outputSchema`, `annotations`, `risk` and `pathMatches`. The shared parser assigns risk in this order.

1. Explicit `CONSEQUENTIAL` or `consequentialHint: true` takes priority.
2. `readOnlyHint: true` yields READ unless the tool explicitly declares WRITE.
3. Other tools default to WRITE. When migrating a read-only tool, set the annotation explicitly.

Use a full path template such as `/browse/:id`. Each parameter matches one nonempty segment. Matching is case-sensitive, respects trailing slashes, ignores query strings and rejects encoded path separators. Include `#` in the template for a hash route such as `/app/#/browse/:issueKey`. Templates support up to 200 characters and matched routes up to 2,048. Omitting `pathMatches` covers the entire origin.

## Write the manifest and callback

Create `adapters/example-page-title/` and save the following files there. Replace the example values before submitting. IDs start with a lowercase letter and use lowercase letters, digits and single hyphens. Versions use numeric `major.minor.patch`.

`adapter.json`

```json
{
  "schemaVersion": 3,
  "id": "example-page-title",
  "name": "Example Page Title",
  "version": "1.0.0",
  "description": "Read the title of a supported page.",
  "author": "Example Author",
  "origin": "https://example.test",
  "entry": "index.js",
  "capabilities": {
    "domRead": true,
    "domWrite": false,
    "network": [],
    "openTabs": false,
    "storage": false
  },
  "tools": [
    {
      "name": "read_page_title",
      "title": "Read page title",
      "description": "Read the title of the current page.",
      "pathMatches": "/browse/:id",
      "inputSchema": {
        "type": "object",
        "properties": {},
        "additionalProperties": false
      },
      "outputSchema": { "type": "object", "required": ["title"] },
      "annotations": { "readOnlyHint": true }
    }
  ]
}
```

`index.js`

```js
toolManager.registerTool({
  name: 'read_page_title',
  execute(_args, { signal }) {
    signal.throwIfAborted();
    return { title: document.title };
  },
});
```

Use `toolManager.registerTool` in the extension’s isolated USER_SCRIPT environment. Keep DOM access, network requests and writes inside callbacks. Validate arguments, propagate cancellation and return JSON-serializable results. Bundle dependencies into one UTF-8 script. Source is limited to 256 KiB and the serialized package to 516,096 bytes.

If you use the upstream `defineTool` workflow, extract the definitions with the upstream packer first. The market requires a complete `tools` list and never imports or runs submitted source to derive it.

## Build and verify

Run `pnpm build` at the repository root. It scans `adapters/`, skipping hidden directories, names starting with an underscore and directories without `adapter.json`. It writes packages to `.generated/adapters/<adapterId>/<version>/package.json`. If a matching published package exists, the bytes must agree. Use a new ID or version for local experiments.

The local preview includes unpublished adapters. The public build includes only catalog records. To pack one adapter separately, use a new output path.

```bash
adapter_dir=adapters/example-page-title
adapter_bundle="$(mktemp -d)/package.json"
pnpm adapter:pack "$adapter_dir/adapter.json" "$adapter_dir/index.js" "$adapter_bundle"
```

The [packer](../scripts/pack-adapter.ts) prepares the pinned snapshot when needed and writes a JSON object containing `manifest` and `source`. Leave `AGENT_TABSET_SOURCE_DIR` unset for standard packaging.

### Signing

To sign a package, set `AGENT_TABSET_SIGNING_KEY` to the path of an Ed25519 PEM private key outside the repository before packing. The packer writes the public signing information to `manifest.publisher`. Keep the private key off Git. Unsigned packages are labeled accordingly. Verify a public key independently on first use. Signed updates must retain the key and increase the version.

### Test on the target site

In a V3-compatible AgentTabset extension, allow user scripts and enable Debug mode. Import the JSON through Adapters in the developer panel. Review the source, tool declarations, permissions and signature before confirming installation.

Open the target site in a Task-owned tab and discover the tools. Test matching and excluded pages, different ports and origins, encoded separators, invalid inputs, missing permissions and cancellation. After same-document navigation out of scope, verify that old tool handles no longer work. Record Chrome, extension version, OS, test time and evidence links.

## Prepare catalog records

Use UTC timestamps with milliseconds and canonical HTTPS links. The synthetic fixtures below illustrate structure only. Supply real evidence for each release.

| Path                                                                                                                                       | Record                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [content/entries/&lt;adapterId&gt;.json](../tests/fixtures/catalog/entries/fixture-v3-reader.json)                                         | Set `schemaVersion: 1`, `kind: "adapter"` and match both IDs to the manifest ID. Include title, summary, category, usage steps, support URL and publisher. Choose tags from [the allowed list](../config/tags.json) or use an empty array. Active entries require a published recommended version and a null status reason. |
| `content/releases/<adapterId>/<version>/package.json`                                                                                      | Use the exact package produced by the packer. Its ID and version must match the directory.                                                                                                                                                                                                                                  |
| [content/releases/&lt;adapterId&gt;/&lt;version&gt;/release.json](../tests/fixtures/catalog/releases/fixture-v3-reader/3.0.0/release.json) | Record the source repository, 40-character commit SHA, license, changes, minimum extension version, data use, verification, review and publication time. Set status to `published` and withdrawal reason to null.                                                                                                           |
| [content/publishers/&lt;publisherId&gt;.json](../tests/fixtures/catalog/publishers/fixture-author.json)                                    | Add a display name, profile, repository and support link for a new publisher. Reuse an existing publisher when appropriate.                                                                                                                                                                                                 |

### Derive release fields

Run this command from the repository root in the same shell as the packing example. Copy the resulting five fields into `release.json`. The catalog loader recomputes and checks them.

```bash
node --input-type=module - "$adapter_bundle" <<'JS'
import { readFile } from 'node:fs/promises';
import { loadUpstreamProtocol, packagePath } from './packages/contracts/src/index.ts';

const protocol = await loadUpstreamProtocol();
const bundle = protocol.parseAdapterBundle(await readFile(process.argv[2], 'utf8'));
const manifest = protocol.parseAdapterManifest(bundle.manifest);
const digests = await protocol.adapterDigests(bundle);
const identity = { adapterId: manifest.id, version: manifest.version, packageDigest: digests.packageDigest };

console.log(JSON.stringify({
  packagePath: protocol.adapterPackagePath?.(identity) ?? packagePath(identity),
  packageBytes: Buffer.byteLength(protocol.serializeAdapterBundle(bundle), 'utf8'),
  ...digests,
  manifest,
}, null, 2));
JS
```

Use the shared serializer and `adapterDigests`. V3 computes the package digest over the canonical manifest and source digest. The source digest preserves original UTF-8 bytes, including line endings and any BOM. Signature verification failures block the build.

## Submit and update

1. Run `pnpm validate:catalog` after building. To validate a separate draft, use `pnpm validate:catalog --content-dir ./draft-catalog`.
2. Submit the required content and evidence in a pull request. Maintainers verify contributor accounts and publisher authority in `content/ownership.json`. Automated checks compare the entry, release, publisher and ownership records.
3. Keep the same ID and create a higher version for updates. Recheck the evidence and update the recommendation. Preserve published bytes and signatures. Never revert a V3 adapter to an older manifest format or reuse a withdrawn version. Follow the [withdrawal procedure](deployment-runbook.md#withdraw-a-version) when needed.
