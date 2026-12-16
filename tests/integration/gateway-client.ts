import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { readFileSync } from 'node:fs';

/**
 * A minimal MCP client that drives the real AgentTabset gateway.
 *
 * The market repository needs to prove that its page's native tools are discoverable by
 * the actual extension. That means speaking MCP to the gateway, not simulating one — a
 * simulated channel would only test the market's idea of the protocol.
 *
 * Only the plumbing lives here: spawn the gateway, write JSON-RPC lines, read the replies.
 * Every tool name, parameter and result shape comes from the pinned upstream revision, so
 * this file cannot drift into a second protocol definition.
 */

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class GatewayClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private sequence = 0;
  private buffer = '';
  private readonly pending = new Map<number, Pending>();
  stderr = '';

  constructor(gatewayScript: string, configPath: string) {
    // The explicit stdio triple is what makes the streams non-null, so no cast is needed.
    this.child = spawn(process.execPath, [gatewayScript], {
      env: { ...process.env, AGENT_TABSET_CONFIG: configPath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', (text: string) => {
      this.stderr += text;
    });

    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (text: string) => {
      this.buffer += text;
      for (;;) {
        const end = this.buffer.indexOf('\n');
        if (end < 0) break;
        const line = this.buffer.slice(0, end);
        this.buffer = this.buffer.slice(end + 1);
        if (line !== '') this.settle(line);
      }
    });

    this.child.on('exit', () => {
      for (const request of this.pending.values()) {
        clearTimeout(request.timer);
        request.reject(new Error(`Gateway exited: ${this.stderr}`));
      }
      this.pending.clear();
    });
  }

  /** Routes one response line to the request that is waiting for it. */
  private settle(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return; // A non-JSON line is not a response; ignore rather than fail a request.
    }
    if (typeof message !== 'object' || message === null) return;
    const id = 'id' in message ? message.id : undefined;
    if (typeof id !== 'number') return;
    const request = this.pending.get(id);
    if (request === undefined) return;
    this.pending.delete(id);
    clearTimeout(request.timer);
    if ('error' in message) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve('result' in message ? message.result : undefined);
  }

  request(method: string, params: unknown, timeoutMs = 15_000): Promise<unknown> {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP timeout for ${method}: ${this.stderr}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  async initialize(name = 'WebMCP Market integration'): Promise<void> {
    await this.request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name, version: '1' },
    });
    this.child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
    );
  }

  /** Calls a browser tool and returns its JSON result. */
  async call(tool: string, args: Record<string, unknown>): Promise<unknown> {
    const response = await this.request('tools/call', { name: tool, arguments: args });
    if (typeof response !== 'object' || response === null || !('content' in response)) {
      throw new Error(`No content in ${tool} response`);
    }
    const content = response.content;
    if (!Array.isArray(content) || content.length === 0)
      throw new Error(`Empty content in ${tool}`);
    const first: unknown = content[0];
    if (typeof first !== 'object' || first === null || !('text' in first)) {
      throw new Error(`No text in ${tool} content`);
    }
    const text = first.text;
    if (typeof text !== 'string') throw new Error(`Non-string text in ${tool}`);
    return JSON.parse(text);
  }

  async close(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    this.child.stdin.end();
    await new Promise<void>((resolve) => this.child.once('exit', () => resolve()));
  }
}

/** Reads the gateway config the extension was paired with, for assertions. */
export function readGatewayConfig(path: string): { extensionId: string; port: number } {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (typeof raw !== 'object' || raw === null) throw new Error('Config is not an object');
  const extensionId = 'extensionId' in raw ? raw.extensionId : undefined;
  const port = 'port' in raw ? raw.port : undefined;
  if (typeof extensionId !== 'string' || typeof port !== 'number') {
    throw new Error('Config is missing extensionId or port');
  }
  return { extensionId, port };
}
