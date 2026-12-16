/**
 * Access to the WebMCP model context.
 *
 * `document.modelContext` exists only in a secure context in a browser that ships WebMCP.
 * Absence is normal: every caller treats `undefined` as "this browser has no WebMCP" and
 * keeps the page working.
 *
 * The API methods are brand-checked. Reading `registerTool` out of the object with
 * `Reflect.get` and calling it standalone throws `Illegal invocation`; the method must be
 * invoked with the context as its receiver. This module exists so both tool registries
 * use the same correctly-bound call.
 */

export type ModelContextApi = NonNullable<Document['modelContext']>;

export type ModelContextToolRegistration = Parameters<ModelContextApi['registerTool']>[0];

/** The context, or `undefined` when the browser does not expose WebMCP. */
export function currentModelContext(): ModelContextApi | undefined {
  const context = Reflect.get(document, 'modelContext') as unknown;
  if (typeof context !== 'object' || context === null) return undefined;
  if (typeof Reflect.get(context, 'registerTool') !== 'function') return undefined;
  // The members above are the only surface this project uses; the local declaration in
  // `webmcp.d.ts` states their shape.
  return context as ModelContextApi;
}

/** Registers one tool with the context as the receiver. */
export function registerModelTool(
  context: ModelContextApi,
  tool: ModelContextToolRegistration,
): void {
  Reflect.apply(Reflect.get(context, 'registerTool') as (...args: unknown[]) => void, context, [
    tool,
  ]);
}
