/**
 * Hosting headers.
 *
 * Generated as a build artifact rather than configured by hand, because the caching rules
 * carry security meaning: a package served from cache would let a withdrawal keep
 * resolving, and a missing CSP would permit inline script. A hand-edited platform config
 * drifts from the code that produces the routes.
 *
 * The format is the `_headers` file used by Cloudflare Pages and Netlify. GitHub Pages
 * cannot set response headers at all and is therefore not a compliant host for this site.
 */

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  // No 'unsafe-inline' and no 'unsafe-eval': the page passes data through a JSON script
  // block and data attributes, never through an executable inline script.
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ');

const BASE_HEADERS = [
  'X-Content-Type-Options: nosniff',
  'Referrer-Policy: no-referrer',
  `Content-Security-Policy: ${CONTENT_SECURITY_POLICY}`,
];

/**
 * Rule set, ordered from most specific to least.
 *
 * Most `_headers` implementations apply the first matching rule for a path, so ordering is
 * part of the contract rather than cosmetic.
 */
export interface HeaderRule {
  readonly pattern: string;
  readonly headers: readonly string[];
}

export const HEADER_RULES: readonly HeaderRule[] = [
  {
    // Packages are immutable by path, but that is a content rule, not a caching licence:
    // `no-store` is what makes a withdrawal take effect immediately.
    pattern: '/packages/*',
    headers: [
      'Content-Type: application/json; charset=utf-8',
      'Cache-Control: no-store',
      ...BASE_HEADERS,
    ],
  },
  {
    // Revalidated every time. Withdrawn entries and updated recommendations must not be
    // served stale.
    pattern: '/catalog/*',
    headers: [
      'Content-Type: application/json; charset=utf-8',
      'Cache-Control: no-cache',
      ...BASE_HEADERS,
    ],
  },
  {
    // Hashed file names change whenever the contents do, so a long cache is safe and is
    // the only way a repeat visit avoids re-downloading the bundle.
    pattern: '/assets/*',
    headers: ['Cache-Control: public, max-age=31536000, immutable', ...BASE_HEADERS],
  },
  {
    pattern: '/adapters/*',
    headers: ['Cache-Control: no-cache', ...BASE_HEADERS],
  },
  {
    pattern: '/sites/*',
    headers: ['Cache-Control: no-cache', ...BASE_HEADERS],
  },
  {
    pattern: '/publishers/*',
    headers: ['Cache-Control: no-cache', ...BASE_HEADERS],
  },
  {
    pattern: '/guides/*',
    headers: ['Cache-Control: no-cache', ...BASE_HEADERS],
  },
  {
    pattern: '/*',
    headers: ['Cache-Control: no-cache', ...BASE_HEADERS],
  },
];

export function renderHeadersFile(): string {
  const blocks = HEADER_RULES.map(
    (rule) => `${rule.pattern}\n${rule.headers.map((header) => `  ${header}`).join('\n')}`,
  );
  return `# GENERATED FILE — do not edit.
#
# Produced by scripts/generate.ts from packages/generator/src/headers.ts.
#
# Platform note: Cloudflare Pages and Netlify read this file. GitHub Pages cannot set
# response headers, so it is not a compliant host: the package no-store rule and the CSP
# would both be unenforceable there.
#
# Ordering matters. Rules are listed most specific first, because implementations apply
# the first matching rule for a path.

${blocks.join('\n\n')}
`;
}

/**
 * The rules `check:release` verifies against the produced file.
 *
 * Kept next to the renderer so a change to one without the other fails the check rather
 * than passing silently.
 */
export const REQUIRED_HEADER_ASSERTIONS: readonly {
  readonly description: string;
  readonly pattern: string;
  readonly expected: string;
}[] = [
  {
    description: 'packages must not be cached, so a withdrawal is immediate',
    pattern: '/packages/*',
    expected: 'Cache-Control: no-store',
  },
  {
    description: 'packages must be served as JSON',
    pattern: '/packages/*',
    expected: 'Content-Type: application/json; charset=utf-8',
  },
  {
    description: 'every rule must send the CSP',
    pattern: '/*',
    expected: `Content-Security-Policy: ${CONTENT_SECURITY_POLICY}`,
  },
  {
    description: 'every rule must send nosniff',
    pattern: '/*',
    expected: 'X-Content-Type-Options: nosniff',
  },
  {
    description: 'every rule must send a referrer policy',
    pattern: '/*',
    expected: 'Referrer-Policy: no-referrer',
  },
  {
    description: 'hashed assets may be cached immutably',
    pattern: '/assets/*',
    expected: 'Cache-Control: public, max-age=31536000, immutable',
  },
];
