import { describe, expect, test } from 'vitest';
import {
  escapeHtml,
  renderPage,
  renderSourceBlock,
  serializeAttributeData,
  serializeJsonScript,
} from '../../../packages/generator/src/index.ts';

/**
 * Escaping is the security boundary between a submission and the published page, so it is
 * tested directly rather than only through a rendered page.
 */
describe('escapeHtml', () => {
  test('escapes the five markup-significant characters', () => {
    expect(escapeHtml('<')).toBe('&lt;');
    expect(escapeHtml('>')).toBe('&gt;');
    expect(escapeHtml('&')).toBe('&amp;');
    expect(escapeHtml('"')).toBe('&quot;');
    expect(escapeHtml("'")).toBe('&#39;');
  });

  test('neutralizes a script injection attempt', () => {
    const escaped = escapeHtml('<script>alert(1)</script>');
    expect(escaped).not.toContain('<script>');
    expect(escaped).toContain('&lt;script&gt;');
  });

  test('neutralizes an attribute-breaking attempt', () => {
    const escaped = escapeHtml('" onmouseover="alert(1)');
    // The quote is escaped, so the attribute cannot be terminated early.
    expect(escaped).not.toContain('"');
    expect(escaped).toContain('&quot;');
  });

  test('escapes ampersands before other characters, not double-escaping', () => {
    // `&` must become `&amp;`, and an existing entity must not survive as one.
    expect(escapeHtml('&lt;')).toBe('&amp;lt;');
  });

  test('leaves ordinary text untouched', () => {
    expect(escapeHtml('Fixture Reader 1.0.0')).toBe('Fixture Reader 1.0.0');
  });
});

describe('serializeAttributeData', () => {
  const decode = (value: string) =>
    value
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');

  test('round-trips through HTML decoding and JSON parsing', () => {
    const value = { title: 'A "quoted" <b>bold</b> & more', n: 1 };
    const encoded = serializeAttributeData(value);
    expect(encoded).not.toContain('"');
    expect(JSON.parse(decode(encoded))).toEqual(value);
  });

  test('cannot break out of a double-quoted attribute', () => {
    const encoded = serializeAttributeData({ evil: '"><script>alert(1)</script>' });
    expect(encoded).not.toContain('"><');
    expect(encoded).not.toContain('<script>');
  });

  test('escapes the line separators that break JavaScript source', () => {
    const encoded = serializeAttributeData({ text: 'a\u2028b\u2029c' });
    expect(encoded).toContain('\\u2028');
    expect(encoded).toContain('\\u2029');
  });
});

describe('serializeJsonScript', () => {
  test('escapes < so a value cannot close the script block early', () => {
    const encoded = serializeJsonScript({ text: '</script><script>alert(1)</script>' });
    expect(encoded).not.toContain('</script>');
    expect(encoded).toContain('\\u003c');
  });

  test('remains valid JSON after escaping', () => {
    const value = { text: '</script>' };
    expect(JSON.parse(serializeJsonScript(value))).toEqual(value);
  });

  test('escapes line separators', () => {
    const encoded = serializeJsonScript({ text: 'a\u2028b' });
    expect(encoded).toContain('\\u2028');
  });
});

describe('renderSourceBlock', () => {
  test('renders source as escaped text inside a pre block', () => {
    const html = renderSourceBlock("registerTool({name:'x'});");
    expect(html).toContain('<pre class="source"');
    expect(html).toContain('registerTool({name:&#39;x&#39;});');
  });

  test('does not execute or embed source markup', () => {
    const html = renderSourceBlock('const x = "<img src=x onerror=alert(1)>";');
    expect(html).not.toContain('<img');
    // No iframe and no run affordance: the block is display-only.
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('<button');
  });

  test('is focusable so long source can be scrolled by keyboard', () => {
    expect(renderSourceBlock('x')).toContain('tabindex="0"');
  });
});

describe('canonical links', () => {
  test('joins the origin and route without doubling the slash', () => {
    const html = renderPage({
      meta: { title: 'T', description: 'D', path: '/adapters/fixture-reader/' },
      siteOrigin: 'http://127.0.0.1:4173/',
      assetTags: '',
      body: '',
    });
    expect(html).toContain('href="http://127.0.0.1:4173/adapters/fixture-reader/"');
    expect(html).not.toContain('4173//');
  });

  test('renders no canonical link without a configured origin', () => {
    const html = renderPage({
      meta: { title: 'T', description: 'D', path: '/adapters/fixture-reader/' },
      siteOrigin: null,
      assetTags: '',
      body: '',
    });
    expect(html).not.toContain('rel="canonical"');
  });
});
