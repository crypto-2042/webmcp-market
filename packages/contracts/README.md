# AgentTabset contract snapshot

The default build compiles the domain and protocol packages from `vendor/agent-tabset/`. pnpm links them as private workspace packages. The [lock file](agent-tabset.lock.json) pins AgentTabset 2.4.0 at commit `f04c838fc3c39c2f242f3ae3835f14f851ff257d`.

## What the lock protects

- `packageRevision` and `handoffRevision` identify the reviewed upstream revisions. The snapshot includes the shared packages and their TypeScript base configuration.
- `snapshotDigest` covers relative paths and original file bytes. [Preparation](../../scripts/contracts-prepare.ts) checks the digest and exact Valibot version before compiling.
- [Contract generation](../../scripts/contracts-emit.ts) produces local build inputs so Node and browser code use the same schemas. Keep generated paths and compiled files out of Git.
- `packageSchemaVersion` describes the version 1 bundle envelope containing `manifest` and `source`. The manifest, catalog, handoff protocol and index have independent versions.

## Shared exports

[loadUpstreamProtocol](src/bridge.ts) loads the pinned implementation. The release checks verify V3 support and report missing exports. V1 and V2 support preserves historical packages.

| Area                                | Key exports                                                                                                       |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Package parsing and canonical bytes | `parseAdapterBundle`, `serializeAdapterBundle`, `parseAdapterManifest`, `adapterDigests`                          |
| V3 tools and permissions            | `AdapterManifestV3Schema`, `AdapterV3ToolSchema`, `applicableAdapterTools`, `adapterPermissionPatterns`           |
| Signing and updates                 | `adapterSigningPayload`, `adapterUpdateBlock`, `compareAdapterVersions`                                           |
| Package URLs                        | `adapterPackagePath`, `parseAdapterPackageUrl`                                                                    |
| Handoff                             | `AdapterOfferSchema`, `AdapterOfferResponseSchema`, `AdapterOfferFailureCodeSchema`, `MARKETPLACE_BRIDGE_CHANNEL` |
| Detail status                       | `AdapterStatusQuerySchema`, `AdapterStatusResponseSchema`, `parseMarketplaceDetailUrl`                            |

Use the upstream package path implementation when available. The [compatibility implementation](src/package-path.ts) is covered by [comparison tests](../../tests/unit/contracts/package-path.test.ts).

The [pinned detail URL parser](vendor/agent-tabset/packages/protocol/src/marketplace.ts) accepts `/adapters/<id>/` and `/adapters/<id>/versions/<version>/`. It rejects the extra `en` segment in English detail links. A simulated client can answer on these pages even when a real client enforcing the contract would reject the URL.

## Update the snapshot

1. Review the upstream changes and verify the shared packages in AgentTabset. Record the revision, schema changes, compatibility impact and test results in the pull request.
2. Prepare an empty snapshot directory to avoid stale files. From the market root, set `revision` to the reviewed commit and adjust the sibling checkout path if needed.

   ```bash
   git -C ../agent-tabset archive "${revision:?Set the reviewed commit first}" tsconfig.base.json packages/domain packages/protocol |
     tar -xf - -C packages/contracts/vendor/agent-tabset
   ```

3. Update the revision fields and exact Valibot version in the lock. Compute the snapshot digest and record it in `snapshotDigest`.

   ```bash
   node --input-type=module -e "import { hashAgentTabsetSnapshot } from './scripts/contracts-prepare.ts'; console.log(await hashAgentTabsetSnapshot('packages/contracts/vendor/agent-tabset'));"
   ```

4. Update the dependency lockfile if dependencies changed. From a clean checkout, run the [build and verification steps](../../README.md#run-locally). Confirm published package digests remain unchanged. Follow the [project rules](../../AGENTS.md).

## External checkouts

Set `AGENT_TABSET_SOURCE_DIR` only for cross-repository work. The checkout must match the pinned revision and have compiled domain and protocol packages. Preparation checks Git HEAD, workspace changes and Valibot. Keep `AGENT_TABSET_ALLOW_DIRTY` unset for CI and release builds. Real integration tests also require the extension and gateway artifacts described in the [runbook](../../docs/deployment-runbook.md#verification).
