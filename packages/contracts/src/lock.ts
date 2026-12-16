import * as v from 'valibot';

export const AGENT_TABSET_LOCK_PATH = 'packages/contracts/agent-tabset.lock.json';

/**
 * The upstream checkout this build is bridged against.
 *
 * The marketplace never installs `@agent-tabset/*` from npm: those packages are private
 * workspace packages with `workspace:*` dependencies, so there is no published artifact
 * to depend on. Instead the build reads a fixed, reviewed checkout and consumes its
 * built `dist/` output. This file is the only place that shape is described.
 */

// A 40-character lowercase hex git revision. The lock pins exactly one, and every
// resolve step re-reads HEAD and refuses to continue if it has moved.
export const RevisionSchema = v.pipe(v.string(), v.regex(/^[0-9a-f]{40}$/));

export const AgentTabsetLockSchema = v.strictObject({
  schemaVersion: v.literal(1),
  // The revision that provides package parsing, serialization and digests. Always
  // required: the marketplace cannot build anything without it.
  packageRevision: RevisionSchema,
  snapshotDigest: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
  // Schema version of the package envelope (`{ manifest, source }`). The manifest inside
  // it carries its own schemaVersion (V3 today), which is an independent version and must
  // not be conflated with this one.
  packageSchemaVersion: v.literal(1),
  // The frozen name of the handoff contract this catalog targets. Recorded so a future
  // contract revision cannot be adopted silently.
  handoffContract: v.literal('marketplace-v1'),
  // The revision that additionally exports `AdapterOfferResponseSchema`. `null` means no
  // such revision has been reviewed yet, and the build must fall back to a labelled
  // stub. This is deliberately a separate field from `packageRevision`: the two
  // capabilities arrive at different times, and collapsing them into one field would
  // force the catalog either to claim handoff support it does not have, or to give up
  // package validation it already has.
  handoffRevision: v.nullable(RevisionSchema),
  // Pinned so the browser-side validators cannot silently drift from the schemas the
  // extension itself runs. The build asserts the resolved checkout agrees.
  valibotVersion: v.string(),
});

export type AgentTabsetLock = v.InferOutput<typeof AgentTabsetLockSchema>;

export function parseAgentTabsetLock(value: unknown): AgentTabsetLock {
  return v.parse(AgentTabsetLockSchema, value);
}

/**
 * What `contracts:prepare` resolved and verified, written to `.generated/` for the other
 * build steps. It carries only paths and identifiers — never adapter source, never a
 * package body, never an environment secret.
 */
export const UpstreamPathsSchema = v.strictObject({
  schemaVersion: v.literal(1),
  checkout: v.string(),
  packageRevision: RevisionSchema,
  protocolDist: v.string(),
  // The upstream domain package is a private workspace package that npm does not serve,
  // so the browser bundle must alias the bare specifier to a real path. Its `dist/` is
  // self-contained ESM (only relative imports), so the package entry resolves the whole
  // graph. Pointing at a single module instead would work only until the protocol build
  // imports something else from it.
  domainEntry: v.string(),
  valibotVersion: v.string(),
});

export type UpstreamPaths = v.InferOutput<typeof UpstreamPathsSchema>;

export function parseUpstreamPaths(value: unknown): UpstreamPaths {
  return v.parse(UpstreamPathsSchema, value);
}
