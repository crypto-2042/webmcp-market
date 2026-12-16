import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type UpstreamPaths, parseUpstreamPaths } from './lock.ts';

/** Builds the one package layout the extension accepts. */
export type UpstreamPackagePathFn = (input: {
  adapterId: string;
  version: string;
  packageDigest: string;
}) => string;

/** Parses an offered URL against a configured marketplace origin. */
export type UpstreamParsePackageUrlFn = (
  origin: string,
  value: string,
) =>
  | {
      origin: string;
      packagePath: string;
      adapterId: string;
      version: string;
      packageDigest: string;
    }
  | undefined;

/** `parseMarketplaceDetailUrl` — recognizes a detail/version route for one adapter. */
export type UpstreamParseDetailUrlFn = (
  origin: string,
  value: string,
) => { origin: string; adapterId: string; version?: string } | undefined;

/** `compareAdapterVersions` — numeric major.minor.patch comparison. */
export type UpstreamCompareVersionsFn = (left: string, right: string) => -1 | 0 | 1;

/**
 * The upstream protocol surface the build consumes.
 *
 * Declared structurally rather than imported from the upstream package: the marketplace
 * has no type-level dependency on a private workspace package.
 *
 * The members are grouped by the revision that first provides them, because the two
 * capabilities genuinely arrive separately. The reviewed baseline `be97f55` parses,
 * serializes and digests packages, but it does not construct or validate distribution
 * paths — those come with the E1 change, along with the handoff response schema.
 * Requiring all of them at once would make the baseline unusable for the work it can
 * already do correctly.
 */
export interface UpstreamProtocol {
  // ---- Present in the baseline revision ----
  readonly parseAdapterBundle: (text: string) => unknown;
  readonly serializeAdapterBundle: (input: unknown) => string;
  readonly adapterDigests: (
    input: unknown,
  ) => Promise<{ sourceDigest: string; packageDigest: string }>;
  /** Parses a manifest-shaped value with the shared schema. */
  readonly parseAdapterManifest: (input: unknown) => unknown;
  readonly MAX_ADAPTER_PACKAGE_BYTES: number;

  // ---- Added by the E1 change; `undefined` on the baseline ----
  /** Absent on the baseline; the marketplace uses its own path builder until then. */
  readonly adapterPackagePath: UpstreamPackagePathFn | undefined;
  readonly parseAdapterPackageUrl: UpstreamParsePackageUrlFn | undefined;
  readonly AdapterOfferResponseSchema: unknown;
  readonly ADAPTER_OFFER_PAGE_TIMEOUT_MS: number | undefined;
  readonly ADAPTER_OFFER_FAILURE_CODES: readonly string[] | undefined;

  // ---- Adapter V3 surface; `undefined` before the V3 revision ----
  /** The shared V3 manifest schema, used for explicit support checks. */
  readonly AdapterManifestV3Schema: unknown;
  /** The shared V3 tool declaration schema. */
  readonly AdapterV3ToolSchema: unknown;
  /** Shared tool routing for a validated manifest and URL. */
  readonly applicableAdapterTools:
    ((manifest: unknown, url: URL) => readonly unknown[]) | undefined;
  /** Shared Chrome host patterns derived from a validated manifest. */
  readonly adapterPermissionPatterns: ((manifest: unknown) => string[]) | undefined;
  /** Shared upgrade/rollback gate between two manifests. */
  readonly adapterUpdateBlock:
    | ((previous: unknown, next: unknown) => 'manifest' | 'publisher' | 'version' | undefined)
    | undefined;
  /** Shared canonical signing payload for a V3 package. */
  readonly adapterSigningPayload: ((pack: unknown) => Uint8Array) | undefined;

  // ---- Added by the marketplace-v2 change; `undefined` before it ----
  /** Detail-page single-adapter status query, answered only on that adapter's page. */
  readonly AdapterStatusQuerySchema: unknown;
  readonly AdapterStatusResponseSchema: unknown;
  readonly ADAPTER_STATUS_FAILURE_CODES: readonly string[] | undefined;
  readonly ADAPTER_STATUS_TIMEOUT_MS: number | undefined;
  readonly parseMarketplaceDetailUrl: UpstreamParseDetailUrlFn | undefined;
  readonly compareAdapterVersions: UpstreamCompareVersionsFn | undefined;

  // ---- Added by the webmcp-marketplace-v1 open bridge; `undefined` before it ----
  readonly MARKETPLACE_BRIDGE_CHANNEL: string | undefined;
  readonly MarketplaceBridgeStatusRequestSchema: unknown;
  readonly MarketplaceBridgeOfferRequestSchema: unknown;
  readonly MarketplaceBridgeRequestSchema: unknown;
  readonly MarketplaceBridgeStatusResponseSchema: unknown;
  readonly MarketplaceBridgeOfferResponseSchema: unknown;
  readonly MarketplaceBridgeReadyEventSchema: unknown;
}

/**
 * Members every supported revision must export.
 *
 * Deliberately excludes the E1 additions: a revision that only parses and digests is a
 * legitimate, fully usable state, and the build must be able to run against it.
 */
const REQUIRED_MEMBERS = [
  'parseAdapterBundle',
  'serializeAdapterBundle',
  'adapterDigests',
  'AdapterManifestSchema',
  'AdapterOfferSchema',
  'MAX_ADAPTER_PACKAGE_BYTES',
  'parse',
] as const;

function assertBridge(module: Record<string, unknown>, paths: UpstreamPaths): void {
  const missing = REQUIRED_MEMBERS.filter((name) => module[name] === undefined);
  if (missing.length > 0) {
    throw new Error(
      `Upstream protocol at ${paths.packageRevision} is missing: ${missing.join(', ')}.\n` +
        'The lock revision and the marketplace bridge have diverged.',
    );
  }
}

export async function loadUpstreamProtocol(generatedDir = '.generated'): Promise<UpstreamProtocol> {
  const raw: unknown = JSON.parse(await readFile(join(generatedDir, 'upstream-path.json'), 'utf8'));
  const paths = parseUpstreamPaths(raw);

  const entry = pathToFileURL(join(paths.protocolDist, 'index.js')).href;
  const module = (await import(/* @vite-ignore */ entry)) as Record<string, unknown>;
  assertBridge(module, paths);

  const parse = module['parse'] as (schema: unknown, value: unknown) => unknown;
  const manifestSchema = module['AdapterManifestSchema'];

  return {
    parseAdapterBundle: (text) => (module['parseAdapterBundle'] as (t: string) => unknown)(text),
    serializeAdapterBundle: (input) =>
      (module['serializeAdapterBundle'] as (i: unknown) => string)(input),
    adapterDigests: (input) =>
      (module['adapterDigests'] as UpstreamProtocol['adapterDigests'])(input),
    parseAdapterManifest: (input) => parse(manifestSchema, input),
    MAX_ADAPTER_PACKAGE_BYTES: module['MAX_ADAPTER_PACKAGE_BYTES'] as number,
    adapterPackagePath: module['adapterPackagePath'] as UpstreamPackagePathFn | undefined,
    parseAdapterPackageUrl: module['parseAdapterPackageUrl'] as
      UpstreamParsePackageUrlFn | undefined,
    AdapterOfferResponseSchema: module['AdapterOfferResponseSchema'],
    AdapterManifestV3Schema: module['AdapterManifestV3Schema'],
    AdapterV3ToolSchema: module['AdapterV3ToolSchema'],
    applicableAdapterTools: module['applicableAdapterTools'] as
      ((manifest: unknown, url: URL) => readonly unknown[]) | undefined,
    adapterPermissionPatterns: module['adapterPermissionPatterns'] as
      ((manifest: unknown) => string[]) | undefined,
    adapterUpdateBlock: module['adapterUpdateBlock'] as
      | ((previous: unknown, next: unknown) => 'manifest' | 'publisher' | 'version' | undefined)
      | undefined,
    adapterSigningPayload: module['adapterSigningPayload'] as
      ((pack: unknown) => Uint8Array) | undefined,
    ADAPTER_OFFER_PAGE_TIMEOUT_MS: module['ADAPTER_OFFER_PAGE_TIMEOUT_MS'] as number | undefined,
    ADAPTER_OFFER_FAILURE_CODES: module['ADAPTER_OFFER_FAILURE_CODES'] as
      readonly string[] | undefined,
    AdapterStatusQuerySchema: module['AdapterStatusQuerySchema'],
    AdapterStatusResponseSchema: module['AdapterStatusResponseSchema'],
    ADAPTER_STATUS_FAILURE_CODES: module['ADAPTER_STATUS_FAILURE_CODES'] as
      readonly string[] | undefined,
    ADAPTER_STATUS_TIMEOUT_MS: module['ADAPTER_STATUS_TIMEOUT_MS'] as number | undefined,
    parseMarketplaceDetailUrl: module['parseMarketplaceDetailUrl'] as
      UpstreamParseDetailUrlFn | undefined,
    compareAdapterVersions: module['compareAdapterVersions'] as
      UpstreamCompareVersionsFn | undefined,
    MARKETPLACE_BRIDGE_CHANNEL: module['MARKETPLACE_BRIDGE_CHANNEL'] as string | undefined,
    MarketplaceBridgeStatusRequestSchema: module['MarketplaceBridgeStatusRequestSchema'],
    MarketplaceBridgeOfferRequestSchema: module['MarketplaceBridgeOfferRequestSchema'],
    MarketplaceBridgeRequestSchema: module['MarketplaceBridgeRequestSchema'],
    MarketplaceBridgeStatusResponseSchema: module['MarketplaceBridgeStatusResponseSchema'],
    MarketplaceBridgeOfferResponseSchema: module['MarketplaceBridgeOfferResponseSchema'],
    MarketplaceBridgeReadyEventSchema: module['MarketplaceBridgeReadyEventSchema'],
  };
}

/**
 * Whether the pinned revision exports the handoff response schema.
 *
 * When false the emitted validator is a labelled stub and the site runs download-only.
 */
export function hasHandoffSchema(protocol: UpstreamProtocol): boolean {
  return protocol.AdapterOfferResponseSchema !== undefined;
}

/**
 * Whether the pinned revision builds and validates distribution paths itself.
 *
 * When false the marketplace uses its own implementation, which is checked against the
 * upstream one as soon as it becomes available.
 */
export function hasPackagePathSupport(protocol: UpstreamProtocol): boolean {
  return protocol.adapterPackagePath !== undefined;
}

/**
 * Whether the pinned revision exports the marketplace-v2 status surface.
 *
 * The check is deliberately separate from the handoff one: a revision can serve the v1
 * offer contract without the detail-page status query, and emitting a real entry that
 * imports names the checkout does not have would leave a bundle that fails at build time
 * with a resolution error instead of a clear contract message.
 */
export function hasStatusContract(protocol: UpstreamProtocol): boolean {
  return (
    protocol.AdapterStatusQuerySchema !== undefined &&
    protocol.AdapterStatusResponseSchema !== undefined &&
    protocol.ADAPTER_STATUS_FAILURE_CODES !== undefined &&
    protocol.ADAPTER_STATUS_TIMEOUT_MS !== undefined &&
    protocol.parseMarketplaceDetailUrl !== undefined &&
    protocol.compareAdapterVersions !== undefined
  );
}

/**
 * Whether the pinned revision exports the open `window.postMessage` bridge.
 *
 * This is a third capability, separate from the v1 offer schema and the v2 status
 * query: the bridge is what removes the hardcoded extension id. Emitting a real entry
 * that imports it against an older checkout must fail before the bundle is written.
 */
export function hasMarketplaceBridge(protocol: UpstreamProtocol): boolean {
  return (
    protocol.MARKETPLACE_BRIDGE_CHANNEL === 'webmcp-marketplace-v1' &&
    protocol.MarketplaceBridgeStatusRequestSchema !== undefined &&
    protocol.MarketplaceBridgeOfferRequestSchema !== undefined &&
    protocol.MarketplaceBridgeRequestSchema !== undefined &&
    protocol.MarketplaceBridgeStatusResponseSchema !== undefined &&
    protocol.MarketplaceBridgeOfferResponseSchema !== undefined &&
    protocol.MarketplaceBridgeReadyEventSchema !== undefined
  );
}

/**
 * Whether the pinned revision accepts a `schemaVersion: 2` manifest.
 *
 * A capability probe is used rather than a version comparison: the lock records the
 * package revision, not the adapter schema revision, and a checkout can lag the v2
 * contract. The probe is never installed or published; it only tells the packaging
 * tooling whether emitting v2 bytes would produce something the shared parser accepts.
 */
/** The only part of the protocol the v2 probe needs. */
export type AdapterManifestParser = Pick<UpstreamProtocol, 'parseAdapterManifest'>;

const manifestV2Support = new WeakMap<AdapterManifestParser, boolean>();

export function hasAdapterManifestV2(protocol: AdapterManifestParser): boolean {
  const cached = manifestV2Support.get(protocol);
  if (cached !== undefined) return cached;
  let supported: boolean;
  try {
    protocol.parseAdapterManifest({
      schemaVersion: 2,
      id: 'schema-probe',
      name: 'Schema probe',
      version: '1.0.0',
      origin: 'https://probe.example',
      entry: 'index.js',
      tools: [{ name: 'probe', risk: 'READ' }],
    });
    supported = true;
  } catch {
    supported = false;
  }
  manifestV2Support.set(protocol, supported);
  return supported;
}

/**
 * A minimal, structurally complete V3 manifest.
 *
 * The probe is never installed or published. It only checks whether the shared parser
 * accepts the V3 shape, which `hasAdapterManifestV2` cannot tell: a revision can accept
 * V2 and still reject V3.
 */
const V3_PROBE_MANIFEST = {
  schemaVersion: 3,
  id: 'schema-probe',
  name: 'Schema probe',
  version: '1.0.0',
  origin: 'https://probe.example',
  entry: 'index.js',
  capabilities: {
    domRead: true,
    domWrite: false,
    network: [],
    openTabs: false,
    storage: false,
  },
  tools: [
    {
      name: 'probe',
      description: 'Probe tool',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
    },
  ],
};

const manifestV3Support = new WeakMap<AdapterManifestParser, boolean>();

export function hasAdapterManifestV3(protocol: AdapterManifestParser): boolean {
  const cached = manifestV3Support.get(protocol);
  if (cached !== undefined) return cached;
  let supported: boolean;
  try {
    protocol.parseAdapterManifest(V3_PROBE_MANIFEST);
    supported = true;
  } catch {
    supported = false;
  }
  manifestV3Support.set(protocol, supported);
  return supported;
}

/**
 * Exports the build side needs to publish V3 packages.
 *
 * The lock now pins a V3 revision, so a missing export is a contract/build mismatch and is
 * reported explicitly rather than surfacing later as a missing-field parse error.
 */
export function missingV3Exports(protocol: UpstreamProtocol): string[] {
  const required: readonly (keyof UpstreamProtocol)[] = [
    'compareAdapterVersions',
    'adapterPackagePath',
    'AdapterManifestV3Schema',
    'AdapterV3ToolSchema',
    'applicableAdapterTools',
    'adapterPermissionPatterns',
    'adapterUpdateBlock',
    'adapterSigningPayload',
  ];
  return required.filter((name) => protocol[name] === undefined);
}
