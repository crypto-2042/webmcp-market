import { describe, expect, test } from 'vitest';
import {
  CONTENT_SECURITY_POLICY,
  HEADER_RULES,
  REQUIRED_HEADER_ASSERTIONS,
  renderHeadersFile,
} from '../../../packages/generator/src/index.ts';

const file = renderHeadersFile();
/**
 * Comment lines wrap and each carries a `#` prefix, so the `#` markers are stripped and
 * whitespace collapsed before matching prose that spans a line break.
 */
const flat = file
  .split('\n')
  .map((line) => line.replace(/^#\s?/, ''))
  .join(' ')
  .replace(/\s+/g, ' ');

describe('renderHeadersFile', () => {
  test('emits one block per rule', () => {
    for (const rule of HEADER_RULES) {
      expect(file).toContain(`${rule.pattern}\n`);
    }
  });

  test('declares itself generated so nobody hand-edits it', () => {
    expect(file.startsWith('# GENERATED FILE')).toBe(true);
  });

  test('names the platforms and the one that cannot comply', () => {
    // GitHub Pages cannot set headers, so the no-store rule and the CSP would not apply.
    expect(flat).toContain('GitHub Pages cannot set response headers');
  });

  test('documents that rule order is significant', () => {
    expect(flat).toContain('Ordering matters');
  });

  test('indents headers under their pattern', () => {
    expect(file).toMatch(/^\/packages\/\*\n {2}Content-Type:/m);
  });
});

describe('caching rules', () => {
  test('packages are never cached, so a withdrawal takes effect immediately', () => {
    const packages = HEADER_RULES.find((rule) => rule.pattern === '/packages/*');
    expect(packages?.headers).toContain('Cache-Control: no-store');
  });

  test('catalog and pages are revalidated rather than cached', () => {
    for (const pattern of ['/catalog/*', '/adapters/*', '/sites/*', '/publishers/*', '/guides/*']) {
      const rule = HEADER_RULES.find((entry) => entry.pattern === pattern);
      expect(rule?.headers, pattern).toContain('Cache-Control: no-cache');
    }
  });

  test('only hashed assets are cached immutably', () => {
    for (const rule of HEADER_RULES) {
      const immutable = rule.headers.some((header) => header.includes('immutable'));
      if (immutable) expect(rule.pattern).toBe('/assets/*');
    }
  });

  test('the catch-all rule exists so no path is served without headers', () => {
    const last = HEADER_RULES.at(-1);
    expect(last?.pattern).toBe('/*');
  });
});

describe('security headers', () => {
  test('every rule carries nosniff, a referrer policy and the CSP', () => {
    for (const rule of HEADER_RULES) {
      expect(rule.headers, rule.pattern).toContain('X-Content-Type-Options: nosniff');
      expect(rule.headers, rule.pattern).toContain('Referrer-Policy: no-referrer');
      expect(rule.headers, rule.pattern).toContain(
        `Content-Security-Policy: ${CONTENT_SECURITY_POLICY}`,
      );
    }
  });

  test('the CSP admits no inline or evaluated script', () => {
    // Either would defeat the site's reason for passing data through JSON blocks.
    expect(CONTENT_SECURITY_POLICY).not.toContain('unsafe-inline');
    expect(CONTENT_SECURITY_POLICY).not.toContain('unsafe-eval');
  });

  test('the CSP restricts scripts to the same origin', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self'");
  });

  test('the CSP forbids framing and object embedding', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
  });

  test('connect-src does not admit arbitrary third parties', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("connect-src 'self'");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/connect-src[^;]*https:/);
  });

  test('packages are served as JSON', () => {
    const packages = HEADER_RULES.find((rule) => rule.pattern === '/packages/*');
    expect(packages?.headers).toContain('Content-Type: application/json; charset=utf-8');
  });
});

describe('required assertions stay in step with the rules', () => {
  test('each assertion names a rule and header that actually exist', () => {
    // A drifting assertion list would make check:release pass while checking nothing.
    for (const assertion of REQUIRED_HEADER_ASSERTIONS) {
      const rule = HEADER_RULES.find((entry) => entry.pattern === assertion.pattern);
      expect(rule, `no rule for ${assertion.pattern}`).toBeDefined();
      expect(rule?.headers, `${assertion.pattern} lacks "${assertion.expected}"`).toContain(
        assertion.expected,
      );
    }
  });
});
