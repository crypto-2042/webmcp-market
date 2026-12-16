/**
 * HTML escaping.
 *
 * Every catalog value rendered into a page passes through here. Entry titles, summaries,
 * changelogs and adapter source text all originate from submissions, so they are treated
 * as untrusted: nothing is ever concatenated into markup unescaped, and there is no
 * "trusted HTML" path anywhere in the generator.
 *
 * The generator produces strings rather than using a template engine so that the escaping
 * is explicit at every interpolation, and so the rules can be tested directly.
 */

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Escapes text for either an element body or a quoted attribute.
 *
 * Both quote characters are escaped even though only one usually delimitates an
 * attribute: templates are edited over time, and a value escaped for one context must not
 * become unsafe after someone moves it to another.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ENTITIES[character] ?? character);
}

/**
 * Serializes a value into a `data-*` attribute.
 *
 * The result is HTML-escaped, so the browser decodes it back to the original JSON before
 * `JSON.parse` sees it. The line separators U+2028 and U+2029 are escaped as well: they
 * are valid inside JSON strings but were historically invalid in JavaScript source, and
 * escaping them costs nothing.
 */
export function serializeAttributeData(value: unknown): string {
  return escapeHtml(
    JSON.stringify(value)
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029'),
  );
}

/**
 * Serializes JSON for a `<script type="application/json">` block.
 *
 * This is the only sanctioned way to hand structured data to the page. A `<script>`
 * element with a JSON type is not executed and is therefore not subject to `script-src`,
 * which is what lets the site keep a CSP with no `'unsafe-inline'`. An executable inline
 * script would be blocked; this is not.
 *
 * `<` is escaped so a value containing `</script>` cannot close the block early.
 */
export function serializeJsonScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Renders adapter source as a text block.
 *
 * The source is displayed exactly as the package contains it, only escaped. It is never
 * executed, never placed in an iframe, and never offered through a "run" affordance: the
 * marketplace reviews packages, it does not run them.
 */
export function renderSourceBlock(source: string): string {
  return `<pre class="source" tabindex="0"><code>${escapeHtml(source)}</code></pre>`;
}
