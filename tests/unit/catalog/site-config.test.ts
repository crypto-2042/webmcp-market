import { describe, expect, test } from 'vitest';
import * as v from 'valibot';
import { SiteConfigSchema } from '../../../packages/catalog/src/index.ts';

/**
 * Site configuration accepts an HTTP origin for test environments without TLS.
 *
 * The origin still has to be a canonical origin: no path, query, fragment, credentials
 * or non-http(s) scheme. Production is expected to use HTTPS, but that is a deployment
 * decision rather than a schema rule.
 */
const handoff = (siteOrigin: string) => ({
  schemaVersion: 1,
  mode: 'handoff',
  siteOrigin,
  supportUrl: 'https://market.example/support',
  securityContact: 'security@market.example',
  logRetentionDays: 7,
  extensionInstallUrl: 'https://market.example/extension',
  minHandoffExtensionVersion: '0.8.0',
  handoffContract: 'marketplace-v1',
});

describe('site configuration', () => {
  test('accepts an http origin in handoff mode', () => {
    expect(v.safeParse(SiteConfigSchema, handoff('http://127.0.0.1:4173/')).success).toBe(true);
  });

  test('still rejects an origin that is not an origin', () => {
    for (const origin of ['http://127.0.0.1:4173/market', 'ftp://market.example/']) {
      expect(v.safeParse(SiteConfigSchema, handoff(origin)).success, origin).toBe(false);
    }
  });

  test('rejects a leftover extensionId in handoff mode', () => {
    // The open bridge discovers compatible clients; a hardcoded Chrome extension id is
    // no longer part of the contract and must not be silently ignored.
    const config = { ...handoff('http://127.0.0.1:4173/'), extensionId: 'a'.repeat(32) };
    expect(v.safeParse(SiteConfigSchema, config).success).toBe(false);
  });
});
