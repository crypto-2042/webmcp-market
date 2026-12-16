/*
 * Template Adapter for one site origin.
 *
 * Runs in the extension's isolated USER_SCRIPT world. The page DOM is available; the
 * provided API is `toolManager.registerTool({ name, execute })`, which binds a handler to
 * the tool declaration in adapter.json. Do not import remote code and do not perform
 * network, DOM write or storage work at load time: register the tools, then do the work
 * inside `execute`.
 *
 * Tool metadata (title, description, input/output schema, risk, pathMatches and
 * annotations) lives in adapter.json. Keep the registered names here and the declared
 * tools there in sync: the manifest is the reviewed declaration, and the extension checks
 * it before discovery and before every call.
 */

toolManager.registerTool({
  name: 'read_page_title',
  execute(_args, { signal }) {
    signal.throwIfAborted();
    return { title: document.title, path: location.pathname };
  },
});

toolManager.registerTool({
  name: 'read_item',
  execute(_args, { signal }) {
    signal.throwIfAborted();
    const match = /^\/items\/([^/]+)$/.exec(location.pathname);
    if (match === null) {
      throw new Error('Expected an item page');
    }
    return { itemId: match[1] };
  },
});
