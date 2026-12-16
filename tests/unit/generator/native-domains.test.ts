import * as v from 'valibot';
import { describe, expect, test } from 'vitest';
import { NativeEntrySchema, type NativeEntry } from '../../../packages/catalog/src/index.ts';
import { entryDomains, renderHome, type EntryView } from '../../../packages/generator/src/index.ts';

const native: NativeEntry = v.parse(NativeEntrySchema, {
  schemaVersion: 1,
  entryId: 'native-example',
  kind: 'native',
  publisherId: 'example-publisher',
  title: 'Native Example',
  summary: 'A native WebMCP site.',
  category: 'developer-tools',
  tags: [],
  usage: [{ title: 'Open it', body: 'Open the site in a Task.' }],
  supportUrl: 'https://support.example/',
  status: 'active',
  statusReason: null,
  entryUrl: 'https://example.test/native',
  domains: ['example.test', 'api.example.test'],
  capabilities: 'Native tools.',
  loginRequired: false,
  verification: {
    testedAt: '2026-12-15T00:00:00.000Z',
    agentTabsetVersion: '0.7.0',
    chromeVersion: '155.0.8054.0',
    platform: 'macos',
    evidenceUrl: 'https://example.test/evidence/native-example',
    notes: 'Unit fixture.',
  },
  ownershipEvidenceUrl: null,
});

const view: EntryView = {
  entry: native,
  publisher: undefined,
  recommended: undefined,
  latest: undefined,
};

describe('native entry domains', () => {
  test('come from the reviewed entry because there is no package', () => {
    expect(entryDomains(view)).toEqual(['example.test', 'api.example.test']);
  });

  test('appear on the catalog card instead of being dropped', () => {
    const html = renderHome([view]);
    expect(html).toContain('<code>example.test</code>');
    expect(html).toContain('<code>api.example.test</code>');
    expect(html).toContain(
      '&quot;domains&quot;:[&quot;example.test&quot;,&quot;api.example.test&quot;]',
    );
  });
});
