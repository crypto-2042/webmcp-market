/**
 * The WebMCP surface this site uses.
 *
 * Declared locally rather than pulled from a types package: the API is small, still
 * shipping, and a local declaration states exactly which members this project depends on.
 * If the shape changes upstream, this file is what fails to compile.
 *
 * `document.modelContext` exists only in a secure context in a browser that ships WebMCP.
 * Absence is normal, so every use site checks for it rather than assuming it.
 */

interface ModelContextTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: unknown;
  readonly annotations?: {
    readonly readOnlyHint?: boolean;
    readonly consequentialHint?: boolean;
    readonly untrustedContentHint?: boolean;
  };
  /** The window the tool was registered from; WebMCP populates this itself. */
  readonly window?: Window;
  /** The origin the tool was registered from. */
  readonly origin?: string;
}

interface ModelContext {
  registerTool(tool: {
    name: string;
    description: string;
    inputSchema: unknown;
    annotations?: {
      readOnlyHint?: boolean;
      consequentialHint?: boolean;
      untrustedContentHint?: boolean;
    };
    execute: (args: Record<string, unknown>) => unknown;
  }): void;
  getTools(): Promise<ModelContextTool[]>;
  executeTool(
    tool: ModelContextTool,
    args: Record<string, unknown>,
    options: { signal: AbortSignal },
  ): Promise<unknown>;
}

interface Document {
  readonly modelContext?: ModelContext;
}
