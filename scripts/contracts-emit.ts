import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  AGENT_TABSET_LOCK_PATH,
  hasMarketplaceBridge,
  hasStatusContract,
  loadUpstreamProtocol,
} from '../packages/contracts/src/index.ts';

/**
 * Emits the browser validator into `.generated/`.
 *
 * Two shapes are possible and the lock decides which:
 *
 * - `handoffRevision` set: the module re-exports the reviewed upstream schemas. The page
 *   and the extension then validate with one implementation.
 * - `handoffRevision` null: a labelled stub is emitted. The site builds and runs in
 *   download-only mode, and `HANDOFF_IS_STUB` is `true` so nothing can present the
 *   placeholder as working integration.
 *
 * The stub is not a paraphrase of the contract. It is a plain object schema shaped from
 * the frozen error code list, used only to exercise UI states in tests; it never travels
 * on the wire and is never reached by a real handoff.
 */

const GENERATED = '.generated';

const REAL_ENTRY = `// GENERATED FILE — do not edit.
// Source: reviewed upstream revision from ${AGENT_TABSET_LOCK_PATH}.
//
// The marketplace validates handoff responses with the same schema objects the extension
// runs, so this module re-exports rather than restates. Regenerate with
// \`pnpm contracts:emit\` after any lock change.
export {
  ADAPTER_OFFER_FETCH_TIMEOUT_MS,
  ADAPTER_OFFER_PAGE_TIMEOUT_MS,
  ADAPTER_OFFER_FAILURE_CODES,
  AdapterOfferFailureCodeSchema,
  AdapterOfferSchema,
  AdapterOfferResponseSchema,
  // marketplace-v2 additions. The v1 exports above are unchanged and remain the only
  // handoff envelope; these describe the detail page's read-only status query.
  ADAPTER_STATUS_FAILURE_CODES,
  ADAPTER_STATUS_TIMEOUT_MS,
  AdapterStatusQuerySchema,
  AdapterStatusResponseSchema,
  compareAdapterVersions,
  parseMarketplaceDetailUrl,
  // webmcp-marketplace-v1: the open window.postMessage bridge. These are additive; the
  // v1 offer and v2 status payload schemas above are unchanged.
  MARKETPLACE_BRIDGE_CHANNEL,
  MarketplaceBridgeStatusRequestSchema,
  MarketplaceBridgeOfferRequestSchema,
  MarketplaceBridgeRequestSchema,
  MarketplaceBridgeStatusResponseSchema,
  MarketplaceBridgeOfferResponseSchema,
  MarketplaceBridgeReadyEventSchema,
} from '@agent-tabset/protocol';

export { safeParse } from 'valibot';

// The inferred types are re-exported under the contract's names so the page's imports
// resolve identically against the stub and the real entry. Declaring them here rather
// than importing keeps the emitted module free of type-only imports a bundler would
// have to strip.
export type AdapterOffer = import('@agent-tabset/protocol').AdapterOffer;
export type AdapterOfferResponse = import('@agent-tabset/protocol').AdapterOfferResponse;
export type AdapterStatusQuery = import('@agent-tabset/protocol').AdapterStatusQuery;
export type AdapterStatusResponse = import('@agent-tabset/protocol').AdapterStatusResponse;
export type InstalledAdapterStatus = import('@agent-tabset/protocol').InstalledAdapterStatus;
export type MarketplaceBridgeStatusRequest =
  import('@agent-tabset/protocol').MarketplaceBridgeStatusRequest;
export type MarketplaceBridgeOfferRequest =
  import('@agent-tabset/protocol').MarketplaceBridgeOfferRequest;
export type MarketplaceBridgeRequest = import('@agent-tabset/protocol').MarketplaceBridgeRequest;
export type MarketplaceBridgeStatusResponse =
  import('@agent-tabset/protocol').MarketplaceBridgeStatusResponse;
export type MarketplaceBridgeOfferResponse =
  import('@agent-tabset/protocol').MarketplaceBridgeOfferResponse;
export type MarketplaceBridgeReadyEvent =
  import('@agent-tabset/protocol').MarketplaceBridgeReadyEvent;

export const HANDOFF_IS_STUB = false;
export const HANDOFF_STUB_REASON = null;
`;

function stubEntry(reason: string): string {
  return `// GENERATED FILE — do not edit.
//
// STUB — the lock has no reviewed handoff revision.
//
// This module exists so the site can build and so UI states can be tested while the
// handoff contract is unimplemented upstream. It is NOT the wire contract: it has never
// sent or received a message, and the site must run in download-only mode while
// HANDOFF_IS_STUB is true.
//
// Reason: ${reason}
import * as v from 'valibot';

export const HANDOFF_IS_STUB = true;
export const HANDOFF_STUB_REASON = ${JSON.stringify(reason)};

// Echoes the frozen constant so a test can assert the page waits the contract's budget
// rather than one it invented. The value is declared here only because the constant is
// not yet exported by the pinned revision.
export const ADAPTER_OFFER_PAGE_TIMEOUT_MS = 15000;
export const ADAPTER_OFFER_FETCH_TIMEOUT_MS = 10000;

export const ADAPTER_OFFER_FAILURE_CODES = [
  'INVALID_ARGUMENT',
  'ADAPTER_OFFER_REJECTED',
  'HOST_PERMISSION_REQUIRED',
  'ADAPTER_OFFER_BUSY',
  'ADAPTER_OFFER_RATE_LIMITED',
  'REQUEST_TIMEOUT',
  'ADAPTER_INTEGRITY_FAILED',
  'INTERNAL_ERROR',
];

export const AdapterOfferFailureCodeSchema = v.picklist(ADAPTER_OFFER_FAILURE_CODES);

// Shapes mirror the frozen contract so the UI state machine can be driven end to end.
// Both are strict: an unexpected field is a failure, exactly as on the wire.
export const AdapterOfferSchema = v.strictObject({
  type: v.literal('adapter.offer'),
  url: v.pipe(v.string(), v.maxLength(2048)),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  author: v.optional(v.pipe(v.string(), v.maxLength(200))),
  version: v.optional(v.pipe(v.string(), v.maxLength(100))),
});

export const AdapterOfferResponseSchema = v.variant('ok', [
  v.strictObject({
    ok: v.literal(true),
    name: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  }),
  v.strictObject({ ok: v.literal(false), code: AdapterOfferFailureCodeSchema }),
]);

// marketplace-v2 shapes. These exist so the site still builds while the lock is
// download-only; the handoff island is not emitted in that mode, so they are never used
// against a wire. The constants mirror the frozen contract.
export const ADAPTER_STATUS_TIMEOUT_MS = 3000;

export const ADAPTER_STATUS_FAILURE_CODES = [
  'INVALID_ARGUMENT',
  'ADAPTER_OFFER_REJECTED',
  'INTERNAL_ERROR',
];
export const AdapterStatusFailureCodeSchema = v.picklist(ADAPTER_STATUS_FAILURE_CODES);

const VersionPattern = /^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$/;
const DigestPattern = /^[0-9a-f]{64}$/;
const AdapterIdPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export const AdapterStatusQuerySchema = v.strictObject({
  type: v.literal('adapter.status'),
  adapterId: v.pipe(v.string(), v.maxLength(100), v.regex(AdapterIdPattern)),
});

export const InstalledAdapterStatusSchema = v.strictObject({
  version: v.pipe(v.string(), v.maxLength(64), v.regex(VersionPattern)),
  packageDigest: v.pipe(v.string(), v.regex(DigestPattern)),
  enabled: v.boolean(),
});

export const AdapterStatusResponseSchema = v.variant('ok', [
  v.strictObject({
    ok: v.literal(true),
    extensionVersion: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
    downloadPermission: v.boolean(),
    installed: v.nullable(InstalledAdapterStatusSchema),
  }),
  v.strictObject({ ok: v.literal(false), code: AdapterStatusFailureCodeSchema }),
]);

// webmcp-marketplace-v1 bridge shapes. A stub build never mounts the island, so these
// exist only so the page bundle and the transport typecheck against either branch.
export const MARKETPLACE_BRIDGE_CHANNEL = 'webmcp-marketplace-v1';

const MarketplaceBridgeIdSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const MarketplaceClientNameSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(120));

export const MarketplaceBridgeStatusRequestSchema = v.strictObject({
  channel: v.literal(MARKETPLACE_BRIDGE_CHANNEL),
  direction: v.literal('page-to-extension'),
  requestId: MarketplaceBridgeIdSchema,
  providerId: v.exactOptional(MarketplaceBridgeIdSchema),
  payload: AdapterStatusQuerySchema,
});

export const MarketplaceBridgeOfferRequestSchema = v.strictObject({
  channel: v.literal(MARKETPLACE_BRIDGE_CHANNEL),
  direction: v.literal('page-to-extension'),
  requestId: MarketplaceBridgeIdSchema,
  providerId: v.exactOptional(MarketplaceBridgeIdSchema),
  payload: AdapterOfferSchema,
});

export const MarketplaceBridgeRequestSchema = v.union([
  MarketplaceBridgeStatusRequestSchema,
  MarketplaceBridgeOfferRequestSchema,
]);

export const MarketplaceBridgeStatusResponseSchema = v.strictObject({
  channel: v.literal(MARKETPLACE_BRIDGE_CHANNEL),
  direction: v.literal('extension-to-page'),
  requestId: MarketplaceBridgeIdSchema,
  providerId: MarketplaceBridgeIdSchema,
  clientName: MarketplaceClientNameSchema,
  payload: AdapterStatusResponseSchema,
});

export const MarketplaceBridgeOfferResponseSchema = v.strictObject({
  channel: v.literal(MARKETPLACE_BRIDGE_CHANNEL),
  direction: v.literal('extension-to-page'),
  requestId: MarketplaceBridgeIdSchema,
  providerId: MarketplaceBridgeIdSchema,
  clientName: MarketplaceClientNameSchema,
  payload: AdapterOfferResponseSchema,
});

export const MarketplaceBridgeReadyEventSchema = v.strictObject({
  channel: v.literal(MARKETPLACE_BRIDGE_CHANNEL),
  direction: v.literal('extension-to-page'),
  event: v.literal('ready'),
  providerId: MarketplaceBridgeIdSchema,
  clientName: MarketplaceClientNameSchema,
});

// The stub never serves a status query (no island is emitted), so route recognition is
// deliberately absent rather than a second implementation that could drift.
export function parseMarketplaceDetailUrl(
  _origin: string,
  _value: string,
): { origin: string; adapterId: string; version?: string } | undefined {
  return undefined;
}

// Numeric comparison is needed by the compiled state machine even in a stub build. It
// follows the same grammar and arbitrary-precision rule as the upstream function.
export function compareAdapterVersions(left: string, right: string): -1 | 0 | 1 {
  const parts = (value: string): bigint[] => {
    if (!VersionPattern.test(value)) throw new Error('invalid adapter version');
    return value.split('.').map((part) => BigInt(part));
  };
  const a = parts(left);
  const b = parts(right);
  for (let index = 0; index < 3; index += 1) {
    const av = a[index] ?? 0n;
    const bv = b[index] ?? 0n;
    if (av < bv) return -1;
    if (av > bv) return 1;
  }
  return 0;
}

export const safeParse = v.safeParse;

// Same names as the real entry so the page typechecks against either branch.
export type AdapterOffer = v.InferOutput<typeof AdapterOfferSchema>;
export type AdapterOfferResponse = v.InferOutput<typeof AdapterOfferResponseSchema>;
export type AdapterStatusQuery = v.InferOutput<typeof AdapterStatusQuerySchema>;
export type AdapterStatusResponse = v.InferOutput<typeof AdapterStatusResponseSchema>;
export type InstalledAdapterStatus = v.InferOutput<typeof InstalledAdapterStatusSchema>;
export type MarketplaceBridgeStatusRequest = v.InferOutput<
  typeof MarketplaceBridgeStatusRequestSchema
>;
export type MarketplaceBridgeOfferRequest = v.InferOutput<
  typeof MarketplaceBridgeOfferRequestSchema
>;
export type MarketplaceBridgeRequest = v.InferOutput<typeof MarketplaceBridgeRequestSchema>;
export type MarketplaceBridgeStatusResponse = v.InferOutput<
  typeof MarketplaceBridgeStatusResponseSchema
>;
export type MarketplaceBridgeOfferResponse = v.InferOutput<
  typeof MarketplaceBridgeOfferResponseSchema
>;
export type MarketplaceBridgeReadyEvent = v.InferOutput<typeof MarketplaceBridgeReadyEventSchema>;
`;
}

async function main(): Promise<void> {
  const cwd = process.cwd();
  const lockRaw: unknown = JSON.parse(await readFile(join(cwd, AGENT_TABSET_LOCK_PATH), 'utf8'));
  const handoffRevision =
    typeof lockRaw === 'object' && lockRaw !== null && 'handoffRevision' in lockRaw
      ? lockRaw.handoffRevision
      : undefined;

  const outDir = join(cwd, GENERATED, 'contracts');
  await mkdir(outDir, { recursive: true });

  // A type-only shim pointing at the reviewed checkout. The generated entry imports the
  // upstream package for its inferred types, and that package has no node_modules
  // presence, so a path mapping resolves it here instead of across the whole repository.
  const upstreamRaw: unknown = JSON.parse(
    await readFile(join(cwd, GENERATED, 'upstream-path.json'), 'utf8'),
  );
  const upstreamDist =
    typeof upstreamRaw === 'object' && upstreamRaw !== null && 'protocolDist' in upstreamRaw
      ? String(upstreamRaw.protocolDist)
      : undefined;
  if (upstreamDist !== undefined) {
    // The upstream declarations are copied into `.generated/` so their relative `.js`
    // specifiers resolve inside a directory TypeScript owns. Re-exporting the checkout
    // path directly does not work: a bare `export * from '<abs>/index.d.ts'` is rejected
    // for a declaration file, and an ambient `declare module` does not follow the copy's
    // internal specifiers either.
    //
    // Only declarations are copied — no source, no package body — and the path mapping in
    // `tsconfig.base.json` is what makes the bare specifier resolve to them.
    const shimDir = join(cwd, GENERATED, 'upstream-types', 'protocol');
    await rm(shimDir, { recursive: true, force: true });
    await mkdir(shimDir, { recursive: true });
    for (const name of await readdir(upstreamDist)) {
      if (!name.endsWith('.d.ts')) continue;
      await copyFile(join(upstreamDist, name), join(shimDir, name));
    }

    // The protocol declarations reference the upstream domain package, which is private
    // and likewise has no node_modules presence. Its declarations are copied the same way.
    const domainDist = join(dirname(upstreamDist), '..', 'domain', 'dist');
    const domainDir = join(cwd, GENERATED, 'upstream-types', 'domain');
    await rm(domainDir, { recursive: true, force: true });
    await mkdir(domainDir, { recursive: true });
    for (const name of await readdir(domainDist)) {
      if (!name.endsWith('.d.ts')) continue;
      await copyFile(join(domainDist, name), join(domainDir, name));
    }
  }

  if (typeof handoffRevision !== 'string') {
    const reason =
      `${AGENT_TABSET_LOCK_PATH} has handoffRevision: null; ` +
      'no reviewed upstream revision exports AdapterOfferResponseSchema yet';
    await writeFile(join(outDir, 'browser-entry.ts'), stubEntry(reason), 'utf8');
    process.stdout.write(
      'Emitted STUB contract entry (download-only).\n' +
        `  reason: ${reason}\n` +
        '  A real handoff build must wait for a reviewed handoffRevision.\n',
    );
    return;
  }

  // Confirm the pinned revision really exports what a real entry needs before
  // generating one. Generating first and discovering a missing export later would leave
  // a broken artifact on disk.
  const protocol = await loadUpstreamProtocol(join(cwd, GENERATED));
  if (protocol.AdapterOfferResponseSchema === undefined) {
    throw new Error(
      `Lock pins handoffRevision ${handoffRevision} but the checkout does not export ` +
        'AdapterOfferResponseSchema. Refusing to emit a real entry.',
    );
  }
  // The v2 status surface is additive, but a real entry that imports it must refuse to
  // build against a revision that does not have it. This is what catches a lock pinned
  // to a commit that predates the uncommitted checkout the developer built against.
  if (!hasStatusContract(protocol)) {
    throw new Error(
      `Lock pins handoffRevision ${handoffRevision} but the checkout does not export the ` +
        'marketplace-v2 status surface (AdapterStatusQuerySchema, AdapterStatusResponseSchema, ' +
        'ADAPTER_STATUS_FAILURE_CODES, ADAPTER_STATUS_TIMEOUT_MS, parseMarketplaceDetailUrl, ' +
        'compareAdapterVersions). Refusing to emit a real entry.',
    );
  }
  if (protocol.ADAPTER_STATUS_TIMEOUT_MS !== 3000) {
    throw new Error(
      `ADAPTER_STATUS_TIMEOUT_MS is ${String(protocol.ADAPTER_STATUS_TIMEOUT_MS)}; ` +
        'the reviewed contract fixes it at 3000.',
    );
  }
  const statusCodes = protocol.ADAPTER_STATUS_FAILURE_CODES ?? [];
  if (statusCodes.join(',') !== 'INVALID_ARGUMENT,ADAPTER_OFFER_REJECTED,INTERNAL_ERROR') {
    throw new Error(
      `ADAPTER_STATUS_FAILURE_CODES is ${JSON.stringify(statusCodes)}; ` +
        'the reviewed contract is the closed set INVALID_ARGUMENT, ADAPTER_OFFER_REJECTED, INTERNAL_ERROR.',
    );
  }
  // W7 removes the extension id from the page entirely. A real entry that imports the
  // open bridge must refuse a checkout that still only has the extension-id API.
  if (!hasMarketplaceBridge(protocol)) {
    throw new Error(
      `Lock pins handoffRevision ${handoffRevision} but the checkout does not export the ` +
        'webmcp-marketplace-v1 bridge surface (MARKETPLACE_BRIDGE_CHANNEL and the ' +
        'MarketplaceBridge* schemas). Refusing to emit a real entry.',
    );
  }

  await writeFile(join(outDir, 'browser-entry.ts'), REAL_ENTRY, 'utf8');
  process.stdout.write(`Emitted real contract entry from revision ${handoffRevision}.\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
