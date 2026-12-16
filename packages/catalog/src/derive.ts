/**
 * Deriving catalog facts from a released package.
 *
 * Everything here reads the package's own manifest. A submission never supplies these
 * values, so a catalog page cannot describe something the downloaded bytes do not
 * contain.
 *
 * Three manifest shapes are supported because all are legitimate release records:
 *
 * - `schemaVersion: 1` declares one or more `matches` / `excludeMatches` host patterns.
 * - `schemaVersion: 2` declares exactly one `origin`; a tool may carry a `pathMatches`
 *   route pattern that limits the pages on which it is offered.
 * - `schemaVersion: 3` keeps the single `origin`, uses whole-segment route templates for
 *   `pathMatches`, and adds tool titles/descriptions/schemas/annotations, five declared
 *   capabilities and an optional Ed25519 publisher signature. The shared schema has
 *   already normalized every tool's effective `risk` before these values reach the
 *   catalog.
 *
 * The marketplace must not reinterpret one shape as the other. Older releases keep their
 * original digest and display, while newer releases gain the exact single-site scope.
 */

/** Tool hints carried by a V3 declaration. */
export interface ManifestToolAnnotations {
  readonly readOnlyHint?: boolean | undefined;
  readonly consequentialHint?: boolean | undefined;
  readonly untrustedContentHint?: boolean | undefined;
  readonly debugging?: boolean | undefined;
}

/** One declared tool. Only the fields the catalog displays are modelled. */
export interface ManifestToolShape {
  readonly name: string;
  readonly risk?: string | undefined;
  /** v2 regex or v3 path template limiting the pages where the tool applies. */
  readonly pathMatches?: string | undefined;
  /** v3 only. */
  readonly title?: string | undefined;
  /** v3 only. */
  readonly description?: string | undefined;
  /** v3 only. */
  readonly inputSchema?: unknown;
  /** v3 only. */
  readonly outputSchema?: unknown;
  /** v3 only. */
  readonly annotations?: ManifestToolAnnotations | undefined;
}

/** Author-declared V3 capabilities. `network` lists canonical origins. */
export interface ManifestCapabilities {
  readonly domRead: boolean;
  readonly domWrite: boolean;
  readonly network: readonly string[];
  readonly openTabs: boolean;
  readonly storage: boolean;
}

/** The optional V3 publisher signature block. */
export interface ManifestPublisher {
  readonly publicKey: string;
  readonly signature: string;
}

/** The manifest subset this module needs. Kept structural so it stays bridge-free. */
export interface ManifestShape {
  readonly schemaVersion?: number | undefined;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly author?: string | undefined;
  readonly description?: string | undefined;
  /** v1 site patterns. Absent on a v2 manifest. */
  readonly matches?: readonly string[] | undefined;
  /** v1 exclusions. Absent on a v2 manifest. */
  readonly excludeMatches?: readonly string[] | undefined;
  /** v2 single-site origin, for example `https://jira.corp.example:8443`. */
  readonly origin?: string | undefined;
  /** v3 declared capabilities. Absent on v1/v2 manifests. */
  readonly capabilities?: ManifestCapabilities | undefined;
  /** v3 publisher signature. Absent when the package is unsigned. */
  readonly publisher?: ManifestPublisher | undefined;
  readonly tools: readonly ManifestToolShape[];
}

/**
 * Extracts the bare host from one v1 match pattern.
 *
 * Match patterns are already restricted by the shared schema to `scheme://host/*` with
 * no port, path or credentials, so this is mostly defensive. `URL` is used rather than
 * string slicing so IPv4 literals and `localhost` behave the same as DNS names.
 */
function hostOf(pattern: string): string | undefined {
  let url: URL;
  try {
    url = new URL(pattern);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  if (url.port !== '' || url.pathname !== '/*') return undefined;
  return url.hostname;
}

/**
 * A canonical v2 origin: an HTTP(S) origin whose serialization equals the input.
 *
 * Comparing the input against `URL.origin` rejects a trailing slash, a path, a query, a
 * fragment, credentials, host case that the URL parser would rewrite, and an explicit
 * default port. A non-default port is part of the origin and is preserved.
 */
function canonicalOrigin(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  if (url.username !== '' || url.password !== '') return undefined;
  return url.origin === value ? url.origin : undefined;
}

/**
 * Effective v1 domains: every host in `matches`, minus those in `excludeMatches`.
 *
 * The subtraction is what a user actually experiences, so publishing the unsubtracted
 * set would overstate where an adapter runs.
 */
function v1Domains(manifest: ManifestShape): string[] {
  const excluded = new Set<string>();
  for (const pattern of manifest.excludeMatches ?? []) {
    const host = hostOf(pattern);
    if (host !== undefined) excluded.add(host);
  }

  const domains: string[] = [];
  for (const pattern of manifest.matches ?? []) {
    const host = hostOf(pattern);
    if (host === undefined || excluded.has(host) || domains.includes(host)) continue;
    domains.push(host);
  }
  return domains;
}

/**
 * Domains an adapter may run on, for the host-level search index.
 *
 * A v2 origin keeps its port in the origin shown on the page, but the catalog's domain
 * vocabulary is host-only. The detail page therefore uses `originsFromManifest` for the
 * exact scope and this host for search and filtering.
 */
export function domainsFromManifest(manifest: ManifestShape): string[] {
  if (manifest.origin !== undefined) {
    const origin = canonicalOrigin(manifest.origin);
    return origin === undefined ? [] : [new URL(origin).hostname];
  }
  return v1Domains(manifest);
}

/**
 * Exact sites an adapter may run on.
 *
 * For v2 this is the single declared origin, including a non-default port. For v1 it is
 * the origin implied by each effective match pattern; those patterns cannot carry a
 * port, so the origins are scheme + host.
 */
export function originsFromManifest(manifest: ManifestShape): string[] {
  if (manifest.origin !== undefined) {
    const origin = canonicalOrigin(manifest.origin);
    return origin === undefined ? [] : [origin];
  }

  const excluded = new Set<string>();
  for (const pattern of manifest.excludeMatches ?? []) {
    const host = hostOf(pattern);
    if (host !== undefined) excluded.add(host);
  }

  const origins: string[] = [];
  for (const pattern of manifest.matches ?? []) {
    const host = hostOf(pattern);
    if (host === undefined || excluded.has(host)) continue;
    let protocol: string;
    try {
      protocol = new URL(pattern).protocol;
    } catch {
      continue;
    }
    const origin = `${protocol}//${host}`;
    if (!origins.includes(origin)) origins.push(origin);
  }
  return origins;
}

/** Whether the manifest declares any site at all. Used to spot an all-excluded v1 pack. */
export function manifestDeclaresSites(manifest: ManifestShape): boolean {
  return manifest.origin !== undefined || (manifest.matches?.length ?? 0) > 0;
}

/** A tool declaration projected for the catalog and its pages. */
export interface ManifestToolView {
  readonly name: string;
  readonly risk: string;
  readonly pathMatches?: string | undefined;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly inputSchema?: unknown;
  readonly outputSchema?: unknown;
  readonly annotations?: ManifestToolAnnotations | undefined;
}

/** Tool name plus its declared risk, page scope and, for V3, its full declaration. */
export function toolsFromManifest(manifest: ManifestShape): readonly ManifestToolView[] {
  return manifest.tools.map((tool) => {
    const declaration: {
      name: string;
      risk: string;
      pathMatches?: string;
      title?: string;
      description?: string;
      inputSchema?: unknown;
      outputSchema?: unknown;
      annotations?: ManifestToolAnnotations;
    } = {
      name: tool.name,
      // An absent risk normalizes to WRITE, matching the shared schema. Treating it as
      // READ here would understate what the tool may do.
      risk: tool.risk ?? 'WRITE',
    };
    if (typeof tool.pathMatches === 'string') declaration.pathMatches = tool.pathMatches;
    if (typeof tool.title === 'string') declaration.title = tool.title;
    if (typeof tool.description === 'string') declaration.description = tool.description;
    if (tool.inputSchema !== undefined) declaration.inputSchema = tool.inputSchema;
    if (tool.outputSchema !== undefined) declaration.outputSchema = tool.outputSchema;
    if (tool.annotations !== undefined) declaration.annotations = tool.annotations;
    return declaration;
  });
}

/**
 * Author-declared capabilities from a V3 manifest.
 *
 * `undefined` for v1/v2 releases, which predate the capability declaration. These are
 * claims to review, not runtime restrictions.
 */
export function capabilitiesFromManifest(
  manifest: ManifestShape,
): ManifestCapabilities | undefined {
  const capabilities = manifest.capabilities;
  if (capabilities === undefined) return undefined;
  return {
    domRead: capabilities.domRead,
    domWrite: capabilities.domWrite,
    network: [...capabilities.network],
    openTabs: capabilities.openTabs,
    storage: capabilities.storage,
  };
}

/** The V3 publisher key material, or `undefined` when the package is unsigned. */
export function publisherFromManifest(manifest: ManifestShape): ManifestPublisher | undefined {
  return manifest.publisher === undefined
    ? undefined
    : { publicKey: manifest.publisher.publicKey, signature: manifest.publisher.signature };
}

/** Whether the manifest carries a publisher signature, and its public key when present. */
export function signingFromManifest(manifest: ManifestShape): {
  readonly signed: boolean;
  readonly publicKey?: string | undefined;
} {
  const publisher = manifest.publisher;
  return publisher === undefined
    ? { signed: false }
    : { signed: true, publicKey: publisher.publicKey };
}

/**
 * Chrome host permission patterns implied by a manifest.
 *
 * Mirrors the shared `adapterPermissionPatterns`: v1 keeps its match patterns, while
 * v2/v3 grant the host over every port, which can be wider than the exact origin. The
 * page must show this separately from the declared capabilities. Cross-checked against
 * the upstream function in tests so it cannot drift.
 */
export function chromeHostPatternsFromManifest(manifest: ManifestShape): string[] {
  if (manifest.schemaVersion === 1) return [...(manifest.matches ?? [])];
  if (manifest.origin === undefined) return [];
  try {
    const url = new URL(manifest.origin);
    return [`${url.protocol}//${url.hostname}/*`];
  } catch {
    return [];
  }
}

/**
 * The highest risk any declared tool carries, for list-level display.
 * `undefined` when the manifest declares no tools, which the schema forbids but a
 * defensive caller may still encounter.
 */
export function highestRisk(manifest: ManifestShape): string | undefined {
  const order = ['READ', 'WRITE', 'CONSEQUENTIAL'];
  let worst = -1;
  for (const tool of manifest.tools) {
    const index = order.indexOf(tool.risk ?? 'WRITE');
    if (index > worst) worst = index;
  }
  const value = order[worst];
  return value;
}
