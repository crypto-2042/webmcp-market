import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { LOCAL_PREVIEW_DIR, LOCAL_PREVIEW_MARKER } from '../packages/generator/src/routes.ts';

/**
 * A local static file server for development and e2e tests.
 *
 * It reproduces the hosting contract the site depends on, so tests exercise the same
 * behaviour production will: no SPA fallback (a missing file is a real 404), an explicit
 * JSON content type for packages, and `no-store` on package responses.
 *
 * This is a test and development tool. It is not a production hosting solution.
 */

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function argValue(argv: readonly string[], name: string, fallback: string): string {
  const index = argv.indexOf(name);
  const value = index === -1 ? undefined : argv[index + 1];
  return value ?? fallback;
}

const argv = process.argv.slice(2);
const port = Number(argValue(argv, '--port', '4173'));

/**
 * Mount points, most specific first.
 *
 * A single build cannot exercise both site modes, and the mode is baked into the generated
 * markup. Serving the handoff build under a prefix lets the end-to-end tests reach both
 * without a second server or a second port.
 *
 * `--mount <prefix>=<dir>` adds an entry; `--out-dir` sets the root mount.
 */
const mounts: { prefix: string; dir: string }[] = [];
for (let index = 0; index < argv.length; index += 1) {
  if (argv[index] !== '--mount') continue;
  const value = argv[index + 1] ?? '';
  const separator = value.indexOf('=');
  if (separator > 0) {
    mounts.push({
      prefix: value.slice(0, separator),
      dir: resolve(value.slice(separator + 1)),
    });
  }
}
const rootDir =
  argv.includes('--prefer-local') && existsSync(join(LOCAL_PREVIEW_DIR, LOCAL_PREVIEW_MARKER))
    ? LOCAL_PREVIEW_DIR
    : argValue(argv, '--out-dir', 'dist');
mounts.push({ prefix: '/', dir: resolve(rootDir) });
mounts.sort((a, b) => b.prefix.length - a.prefix.length);

/** Resolves a request path to a file root, or undefined when no mount matches. */
function resolveMount(pathname: string): { dir: string; rest: string } | undefined {
  for (const mount of mounts) {
    if (
      mount.prefix === '/' ||
      pathname === mount.prefix ||
      pathname.startsWith(`${mount.prefix}/`)
    ) {
      const rest = mount.prefix === '/' ? pathname : pathname.slice(mount.prefix.length) || '/';
      return { dir: mount.dir, rest };
    }
  }
  return undefined;
}

const server = createServer((request, response) => {
  void (async () => {
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
    let pathname = decodeURIComponent(url.pathname);

    const mount = resolveMount(pathname);
    if (mount === undefined) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    pathname = mount.rest;
    if (pathname.endsWith('/')) pathname += 'index.html';

    // Reject traversal rather than relying on the filesystem to fail.
    const target = join(mount.dir, normalize(pathname));
    if (!target.startsWith(mount.dir)) {
      response.writeHead(403).end('Forbidden');
      return;
    }

    try {
      const info = await stat(target);
      if (!info.isFile()) throw new Error('not a file');
      const body = await readFile(target);
      const extension = extname(target);
      const headers: Record<string, string> = {
        'Content-Type': CONTENT_TYPES[extension] ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      };
      // Packages must never be cached, so a withdrawal takes effect immediately.
      headers['Cache-Control'] = pathname.startsWith('/packages/') ? 'no-store' : 'no-cache';
      response.writeHead(200, headers).end(body);
    } catch {
      // No SPA fallback: a missing route is genuinely missing.
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    }
  })();
});

server.listen(port, '127.0.0.1', () => {
  const described = mounts.map((mount) => `${mount.prefix} → ${mount.dir}`).join(', ');
  process.stdout.write(`preview: http://127.0.0.1:${port}/ (${described})\n`);
});
