import { describe, expect, test } from 'vitest';
import {
  domainsFromManifest,
  highestRisk,
  manifestDeclaresSites,
  originsFromManifest,
  toolsFromManifest,
  type ManifestShape,
} from '../../../packages/catalog/src/index.ts';

function manifest(overrides: Partial<ManifestShape> = {}): ManifestShape {
  return {
    schemaVersion: 1,
    id: 'fixture-reader',
    name: 'Fixture Reader',
    version: '1.0.0',
    matches: ['https://example.test/*'],
    excludeMatches: [],
    tools: [{ name: 'read_title', risk: 'READ' }],
    ...overrides,
  };
}

/** A v2 manifest has no `matches` field; the single origin replaces it. */
function v2Manifest(overrides: Partial<ManifestShape> = {}): ManifestShape {
  return {
    schemaVersion: 2,
    id: 'jira-toolkit',
    name: 'Jira Toolkit',
    version: '2.0.0',
    origin: 'https://jira.corp.example',
    tools: [{ name: 'get_current_context', risk: 'READ' }],
    ...overrides,
  };
}

describe('domainsFromManifest', () => {
  test('derives the bare host from a match pattern', () => {
    expect(domainsFromManifest(manifest())).toEqual(['example.test']);
  });

  test('extracts hosts from several patterns in order', () => {
    const result = domainsFromManifest(
      manifest({
        matches: ['https://a.test/*', 'https://b.test/*'],
      }),
    );
    expect(result).toEqual(['a.test', 'b.test']);
  });

  test('subtracts excluded hosts', () => {
    const result = domainsFromManifest(
      manifest({
        matches: ['https://a.test/*', 'https://b.test/*'],
        excludeMatches: ['https://b.test/*'],
      }),
    );
    expect(result).toEqual(['a.test']);
  });

  test('preserves both schemes as distinct hosts only once', () => {
    // http and https on the same host are one user-visible domain.
    const result = domainsFromManifest(
      manifest({ matches: ['https://a.test/*', 'http://a.test/*'] }),
    );
    expect(result).toEqual(['a.test']);
  });

  test('handles localhost and ipv4 literals', () => {
    const result = domainsFromManifest(
      manifest({ matches: ['http://localhost/*', 'http://127.0.0.1/*'] }),
    );
    expect(result).toEqual(['localhost', '127.0.0.1']);
  });

  test('ignores malformed patterns instead of throwing', () => {
    const result = domainsFromManifest(manifest({ matches: ['not a url', 'https://ok.test/*'] }));
    expect(result).toEqual(['ok.test']);
  });

  test('can produce an empty list when everything is excluded', () => {
    const result = domainsFromManifest(
      manifest({ matches: ['https://a.test/*'], excludeMatches: ['https://a.test/*'] }),
    );
    expect(result).toEqual([]);
  });
});

describe('toolsFromManifest', () => {
  test('defaults an absent risk to WRITE, matching the shared schema', () => {
    const tools = toolsFromManifest(manifest({ tools: [{ name: 'a' }] }));
    expect(tools).toEqual([{ name: 'a', risk: 'WRITE' }]);
  });

  test('preserves a declared risk', () => {
    const tools = toolsFromManifest(
      manifest({
        tools: [
          { name: 'a', risk: 'READ' },
          { name: 'b', risk: 'CONSEQUENTIAL' },
        ],
      }),
    );
    expect(tools).toEqual([
      { name: 'a', risk: 'READ' },
      { name: 'b', risk: 'CONSEQUENTIAL' },
    ]);
  });
});

describe('highestRisk', () => {
  test('returns the most severe declared risk', () => {
    expect(
      highestRisk(
        manifest({
          tools: [
            { name: 'a', risk: 'READ' },
            { name: 'b', risk: 'WRITE' },
          ],
        }),
      ),
    ).toBe('WRITE');
    expect(
      highestRisk(
        manifest({
          tools: [
            { name: 'a', risk: 'CONSEQUENTIAL' },
            { name: 'b', risk: 'READ' },
          ],
        }),
      ),
    ).toBe('CONSEQUENTIAL');
  });

  test('treats an absent risk as WRITE rather than understating it', () => {
    expect(highestRisk(manifest({ tools: [{ name: 'a', risk: 'READ' }, { name: 'b' }] }))).toBe(
      'WRITE',
    );
  });

  test('returns undefined when no tool is declared', () => {
    expect(highestRisk(manifest({ tools: [] }))).toBeUndefined();
  });
});

describe('schema 2 manifest scope', () => {
  test('derives one host from the single origin', () => {
    expect(domainsFromManifest(v2Manifest())).toEqual(['jira.corp.example']);
  });

  test('keeps a non-default port in the exact origin but not in the host domain', () => {
    const pack = v2Manifest({ origin: 'https://jira.corp.example:8443' });
    expect(domainsFromManifest(pack)).toEqual(['jira.corp.example']);
    expect(originsFromManifest(pack)).toEqual(['https://jira.corp.example:8443']);
  });

  test('ignores a non-canonical or non-HTTP origin instead of widening the scope', () => {
    for (const origin of [
      'https://jira.corp.example/',
      'https://jira.corp.example/jira',
      'https://jira.corp.example:443',
      'https://JIRA.corp.example',
      'ftp://jira.corp.example',
      'https://user:pass@jira.corp.example',
    ]) {
      expect(domainsFromManifest(v2Manifest({ origin })), origin).toEqual([]);
      expect(originsFromManifest(v2Manifest({ origin })), origin).toEqual([]);
    }
  });

  test('a v2 manifest declares a site even without match patterns', () => {
    expect(manifestDeclaresSites(v2Manifest())).toBe(true);
    expect(manifestDeclaresSites(manifest())).toBe(true);
    expect(manifestDeclaresSites(manifest({ matches: [], excludeMatches: [] }))).toBe(false);
  });

  test('preserves pathMatches on the tool declaration', () => {
    const tools = toolsFromManifest(
      v2Manifest({
        tools: [
          { name: 'get_current_context', risk: 'READ' },
          { name: 'get_current_issue', risk: 'READ', pathMatches: '^/browse/[^/]+$' },
        ],
      }),
    );
    expect(tools).toEqual([
      { name: 'get_current_context', risk: 'READ' },
      { name: 'get_current_issue', risk: 'READ', pathMatches: '^/browse/[^/]+$' },
    ]);
  });
});

describe('originsFromManifest', () => {
  test('returns the origin implied by each effective v1 match pattern', () => {
    expect(
      originsFromManifest(
        manifest({
          matches: ['https://a.test/*', 'http://a.test/*', 'https://b.test/*'],
        }),
      ),
    ).toEqual(['https://a.test', 'http://a.test', 'https://b.test']);
  });

  test('subtracts exclusions from v1 origins', () => {
    expect(
      originsFromManifest(
        manifest({
          matches: ['https://a.test/*', 'https://b.test/*'],
          excludeMatches: ['https://b.test/*'],
        }),
      ),
    ).toEqual(['https://a.test']);
  });

  test('returns one exact origin for v2', () => {
    expect(originsFromManifest(v2Manifest())).toEqual(['https://jira.corp.example']);
  });
});
