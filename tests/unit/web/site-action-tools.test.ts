import { describe, expect, test } from 'vitest';
import { selectSite } from '../../../apps/web/src/lib/site-action-tools.ts';

/**
 * The site action tool's selection logic.
 *
 * The browser-level behaviour (registration, the click and the new tab) is covered by the
 * Chrome 155 test, because `document.modelContext` does not exist in Node. What can be
 * tested here is the rule for choosing a link: default to the first site, accept only a
 * site the page actually rendered, and never silently substitute another one.
 */

describe('site action selection', () => {
  test('a page without site links selects nothing', () => {
    expect(selectSite([], undefined)).toEqual({ ok: false, reason: 'no_site', available: [] });
  });

  test('omitting the site argument selects the first declared site', () => {
    expect(selectSite(['https://a.test', 'https://b.test'], undefined)).toEqual({
      ok: true,
      origin: 'https://a.test',
    });
  });

  test('an explicitly requested site is selected by exact origin', () => {
    expect(selectSite(['https://a.test', 'https://b.test'], 'https://b.test')).toEqual({
      ok: true,
      origin: 'https://b.test',
    });
  });

  test('an unknown site is rejected rather than falling back to the first', () => {
    expect(selectSite(['https://a.test'], 'https://nope.test')).toEqual({
      ok: false,
      reason: 'unknown_site',
      available: ['https://a.test'],
    });
  });
});
