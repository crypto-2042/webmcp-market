import { beforeAll, describe, expect, test } from 'vitest';
import * as v from 'valibot';
import {
  hasMarketplaceBridge,
  hasStatusContract,
  loadUpstreamProtocol,
  type UpstreamProtocol,
} from '../../../packages/contracts/src/index.ts';

/**
 * The marketplace-v2 status surface the page consumes.
 *
 * These assertions run against the reviewed upstream build (the same `dist/` the page
 * bundles), not a hand-written copy. They fail loudly when the lock points at a revision
 * that predates the status exports, which is exactly the provisional-lock situation.
 */

const ORIGIN = 'https://market.example.test';
const DIGEST = 'a'.repeat(64);

let protocol: UpstreamProtocol;

beforeAll(async () => {
  protocol = await loadUpstreamProtocol();
});

describe('status contract exports', () => {
  test('the pinned revision provides the complete v2 surface', () => {
    expect(hasStatusContract(protocol)).toBe(true);
  });

  test('the probe timeout is the frozen 3000 ms', () => {
    expect(protocol.ADAPTER_STATUS_TIMEOUT_MS).toBe(3000);
  });

  test('the failure code set is closed', () => {
    expect(protocol.ADAPTER_STATUS_FAILURE_CODES).toEqual([
      'INVALID_ARGUMENT',
      'ADAPTER_OFFER_REJECTED',
      'INTERNAL_ERROR',
    ]);
  });
});

describe('AdapterStatusResponseSchema', () => {
  const parse = (value: unknown) =>
    v.safeParse(protocol.AdapterStatusResponseSchema as Parameters<typeof v.safeParse>[0], value);

  test('accepts a not-installed success response', () => {
    expect(
      parse({
        ok: true,
        extensionVersion: '0.8.0',
        downloadPermission: true,
        installed: null,
      }).success,
    ).toBe(true);
  });

  test('accepts an installed response with the enabled flag', () => {
    expect(
      parse({
        ok: true,
        extensionVersion: '0.8.0',
        downloadPermission: false,
        installed: { version: '1.0.0', packageDigest: DIGEST, enabled: false },
      }).success,
    ).toBe(true);
  });

  test('rejects extra fields at both levels', () => {
    // Strictness is what stops the response from becoming a channel for extension state
    // the page is not allowed to read.
    expect(
      parse({
        ok: true,
        extensionVersion: '0.8.0',
        downloadPermission: true,
        installed: null,
        tasks: [],
      }).success,
    ).toBe(false);
    expect(
      parse({
        ok: true,
        extensionVersion: '0.8.0',
        downloadPermission: true,
        installed: {
          version: '1.0.0',
          packageDigest: DIGEST,
          enabled: true,
          reviewId: 'x',
        },
      }).success,
    ).toBe(false);
  });

  test('rejects an unknown failure code', () => {
    expect(parse({ ok: false, code: 'ADAPTER_OFFER_BUSY' }).success).toBe(false);
    expect(parse({ ok: false, code: 'INTERNAL_ERROR' }).success).toBe(true);
  });
});

describe('parseMarketplaceDetailUrl', () => {
  test('recognizes detail and version routes', () => {
    expect(
      protocol.parseMarketplaceDetailUrl?.(ORIGIN, `${ORIGIN}/adapters/fixture-reader/`),
    ).toEqual({ origin: ORIGIN, adapterId: 'fixture-reader' });
    expect(
      protocol.parseMarketplaceDetailUrl?.(
        ORIGIN,
        `${ORIGIN}/adapters/fixture-reader/versions/1.0.0/`,
      ),
    ).toEqual({ origin: ORIGIN, adapterId: 'fixture-reader', version: '1.0.0' });
  });

  test('refuses home, Native and cross-origin routes', () => {
    for (const url of [
      `${ORIGIN}/`,
      `${ORIGIN}/sites/fixture-site/`,
      `${ORIGIN}/publishers/fixture-author/`,
      `https://mirror.test/adapters/fixture-reader/`,
      `${ORIGIN}/adapters/fixture-reader/?x=1`,
    ]) {
      expect(protocol.parseMarketplaceDetailUrl?.(ORIGIN, url), url).toBeUndefined();
    }
  });
});

describe('compareAdapterVersions', () => {
  test('compares numerically, including multi-digit segments', () => {
    expect(protocol.compareAdapterVersions?.('1.10.0', '1.9.0')).toBe(1);
    expect(protocol.compareAdapterVersions?.('1.9.0', '1.10.0')).toBe(-1);
    expect(protocol.compareAdapterVersions?.('2.0.0', '2.0.0')).toBe(0);
  });

  test('rejects malformed versions instead of guessing', () => {
    expect(() => protocol.compareAdapterVersions?.('1.0', '1.0.0')).toThrow();
    expect(() => protocol.compareAdapterVersions?.('1.0.0', 'v1.0.0')).toThrow();
  });
});

describe('webmcp-marketplace-v1 bridge contract', () => {
  const parseRequest = (value: unknown) =>
    v.safeParse(
      protocol.MarketplaceBridgeRequestSchema as Parameters<typeof v.safeParse>[0],
      value,
    );
  const parseStatusResponse = (value: unknown) =>
    v.safeParse(
      protocol.MarketplaceBridgeStatusResponseSchema as Parameters<typeof v.safeParse>[0],
      value,
    );
  const parseReady = (value: unknown) =>
    v.safeParse(
      protocol.MarketplaceBridgeReadyEventSchema as Parameters<typeof v.safeParse>[0],
      value,
    );

  test('the pinned revision provides the complete open-bridge surface', () => {
    expect(hasMarketplaceBridge(protocol)).toBe(true);
    expect(protocol.MARKETPLACE_BRIDGE_CHANNEL).toBe('webmcp-marketplace-v1');
  });

  test('accepts a status request without a providerId', () => {
    expect(
      parseRequest({
        channel: 'webmcp-marketplace-v1',
        direction: 'page-to-extension',
        requestId: 'r1',
        payload: { type: 'adapter.status', adapterId: 'fixture-reader' },
      }).success,
    ).toBe(true);
  });

  test('accepts an offer request addressed to one provider', () => {
    expect(
      parseRequest({
        channel: 'webmcp-marketplace-v1',
        direction: 'page-to-extension',
        requestId: 'r2',
        providerId: 'p1',
        payload: {
          type: 'adapter.offer',
          url: 'https://market.example.test/packages/fixture-reader/1.0.0/' + DIGEST + '.json',
          name: 'Fixture Reader',
        },
      }).success,
    ).toBe(true);
  });

  test('rejects extra fields, wrong direction and a missing payload', () => {
    expect(
      parseRequest({
        channel: 'webmcp-marketplace-v1',
        direction: 'page-to-extension',
        requestId: 'r1',
        payload: { type: 'adapter.status', adapterId: 'fixture-reader' },
        extensionId: 'a'.repeat(32),
      }).success,
    ).toBe(false);
    expect(
      parseRequest({
        channel: 'webmcp-marketplace-v1',
        direction: 'extension-to-page',
        requestId: 'r1',
        payload: { type: 'adapter.status', adapterId: 'fixture-reader' },
      }).success,
    ).toBe(false);
    expect(
      parseRequest({
        channel: 'webmcp-marketplace-v1',
        direction: 'page-to-extension',
        requestId: 'r1',
      }).success,
    ).toBe(false);
  });

  test('validates the response envelope and its status payload', () => {
    expect(
      parseStatusResponse({
        channel: 'webmcp-marketplace-v1',
        direction: 'extension-to-page',
        requestId: 'r1',
        providerId: 'p1',
        clientName: 'AgentTabset',
        payload: {
          ok: true,
          extensionVersion: '0.8.0',
          downloadPermission: true,
          installed: null,
        },
      }).success,
    ).toBe(true);
    expect(
      parseStatusResponse({
        channel: 'webmcp-marketplace-v1',
        direction: 'page-to-extension',
        requestId: 'r1',
        providerId: 'p1',
        clientName: 'AgentTabset',
        payload: {
          ok: true,
          extensionVersion: '0.8.0',
          downloadPermission: true,
          installed: null,
        },
      }).success,
    ).toBe(false);
  });

  test('validates the ready event shape', () => {
    expect(
      parseReady({
        channel: 'webmcp-marketplace-v1',
        direction: 'extension-to-page',
        event: 'ready',
        providerId: 'p1',
        clientName: 'My Fork',
      }).success,
    ).toBe(true);
    expect(
      parseReady({
        channel: 'webmcp-marketplace-v1',
        direction: 'extension-to-page',
        event: 'offer',
        providerId: 'p1',
        clientName: 'My Fork',
      }).success,
    ).toBe(false);
  });
});
