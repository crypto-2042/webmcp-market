import { beforeAll, describe, expect, test } from 'vitest';
import {
  loadUpstreamProtocol,
  type UpstreamProtocol,
} from '../../../packages/contracts/src/index.ts';

let protocol: UpstreamProtocol;

beforeAll(async () => {
  protocol = await loadUpstreamProtocol();
});

const BASE_MANIFEST = {
  schemaVersion: 2,
  id: 'route-fixture',
  name: 'Route fixture',
  version: '2.0.0',
  origin: 'https://example.test',
  entry: 'index.js',
  tools: [{ name: 'route', pathMatches: '^/$' }],
};

function accepts(pathMatches: string): boolean {
  try {
    protocol.parseAdapterManifest({
      ...BASE_MANIFEST,
      tools: [{ name: 'route', pathMatches }],
    });
    return true;
  } catch {
    return false;
  }
}

describe('pathMatches standard regex validation', () => {
  test.each([
    '/browse/[^/]+',
    '/#/xxx/aa',
    '^/#/xxx/[^/]+$',
    '/browse/(?<key>[^/]+)',
    '^/app/#/browse/[^/]+$',
    'BROWSE',
  ])('accepts %j', (pathMatches) => {
    expect(accepts(pathMatches)).toBe(true);
  });

  test.each(['', '(', '[a-', '*', '\\', '(?<name', `^/${'a'.repeat(198)}$`])(
    'rejects %j',
    (pathMatches) => {
      expect(accepts(pathMatches)).toBe(false);
    },
  );
});
