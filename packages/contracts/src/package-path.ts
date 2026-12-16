import { DIGEST_PATTERN, ID_PATTERN, VERSION_PATTERN } from './patterns.ts';

/**
 * Package distribution paths.
 *
 * The extension accepts exactly one layout:
 *
 *   <origin>/packages/<adapterId>/<version>/<packageDigest>.json
 *
 * and rejects anything that merely *normalizes* into it — percent-encoding, dot
 * segments, repeated slashes, a trailing extra segment, or a redirect. The reviewed
 * baseline revision does not export the upstream builder or parser for this shape, so
 * the marketplace implements it here and keeps it byte-for-byte equivalent.
 *
 * `packagePath.test.ts` asserts equivalence against the upstream functions whenever the
 * linked revision provides them. Once E1 lands, the call sites switch to the upstream
 * implementation and this module becomes the fallback for the baseline only.
 */

const PACKAGES_PREFIX = '/packages/';

export function packagePath(input: {
  adapterId: string;
  version: string;
  packageDigest: string;
}): string {
  return `${PACKAGES_PREFIX}${input.adapterId}/${input.version}/${input.packageDigest}.json`;
}

export interface ParsedPackageUrl {
  readonly origin: string;
  readonly packagePath: string;
  readonly adapterId: string;
  readonly version: string;
  readonly packageDigest: string;
}

/**
 * A shippable marketplace origin: canonical, lowercase, HTTPS, default port, real dotted
 * host.
 *
 * `localhost`, IP literals, single labels and `.local` hosts are excluded. This matters
 * beyond tidiness: a page on a development origin must not be able to pass itself off as
 * a distribution origin, and the origin comes from build configuration rather than from
 * anything the page supplies.
 *
 * This deliberately remains HTTPS-only after `siteOrigin` began accepting HTTP: it
 * describes the package URL shape the extension accepts today, and the equivalence test
 * compares it against the upstream parser. Relax it together with the extension.
 */
export function isMarketplaceOrigin(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    url.origin === value &&
    url.port === '' &&
    url.hostname.length <= 253 &&
    url.hostname.includes('.') &&
    !url.hostname.endsWith('.local') &&
    !/^[0-9.]+$/.test(url.hostname) &&
    url.hostname.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  );
}

/**
 * Parses an offered URL against a configured marketplace origin.
 *
 * Returns `undefined` for anything this build does not accept. The caller must not widen
 * the result afterwards: the whole point is that the accepted shape is closed.
 *
 * The raw string is compared against `origin + pathname` rather than trusting `URL`
 * normalization, because `..` segments and percent-escapes are resolved away by the
 * parser while still naming a different request on the wire.
 */
export function parsePackageUrl(origin: string, value: string): ParsedPackageUrl | undefined {
  // The configured origin must itself be a shippable distribution origin before any URL
  // can be measured against it.
  if (!isMarketplaceOrigin(origin)) return undefined;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }

  if (
    url.origin !== origin ||
    // An explicit port, even 443, changes the serialization, so comparing origins alone
    // does not prove the default HTTPS port is in use.
    url.port !== '' ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== ''
  ) {
    return undefined;
  }

  // The URL parser removes dot segments, so `/a/../b/` and `/b/` share a pathname. The
  // raw string is therefore compared against `origin + pathname` before anything else,
  // which rejects a dot-segment or otherwise re-spelled URL that only *normalizes* into
  // the accepted shape.
  if (value !== `${origin}${url.pathname}`) return undefined;

  // Percent-encoding and backslashes can change what a server actually serves.
  if (/%|\\/u.test(url.pathname)) return undefined;

  const segments = url.pathname.split('/');
  if (segments.length !== 5) return undefined;
  const [empty, packages, adapterId, version, file] = segments;
  if (empty !== '' || packages !== 'packages') return undefined;
  if (adapterId === undefined || version === undefined || file === undefined) return undefined;
  if (adapterId === '' || version === '' || file === '') return undefined;
  if (!file.endsWith('.json')) return undefined;

  if (!ID_PATTERN.test(adapterId) || adapterId.length > 100) return undefined;
  if (!VERSION_PATTERN.test(version) || version.length > 64) return undefined;

  const digest = file.slice(0, -'.json'.length);
  if (!DIGEST_PATTERN.test(digest)) return undefined;

  const canonical = packagePath({ adapterId, version, packageDigest: digest });
  if (canonical !== url.pathname) return undefined;

  return { origin, packagePath: canonical, adapterId, version, packageDigest: digest };
}
