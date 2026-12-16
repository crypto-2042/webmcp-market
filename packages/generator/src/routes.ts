/**
 * Route table.
 *
 * Every route is emitted as its own `index.html`, so hosting does not depend on an SPA
 * rewrite rule. A static host serving `dist/adapters/x/index.html` for
 * `/adapters/x/` needs no configuration, and a missing file correctly returns a 404
 * rather than silently rendering the app shell.
 */

export const CATALOG_INDEX_PATH = '/catalog/v1/index.json';
export const LOCAL_PREVIEW_MARKER = '.local-preview';
export const LOCAL_PREVIEW_DIR = '.generated/sites/local';

export function adapterPath(adapterId: string): string {
  return `/adapters/${adapterId}/`;
}

export function versionPath(adapterId: string, version: string): string {
  return `/adapters/${adapterId}/versions/${version}/`;
}

export function sitePath(entryId: string): string {
  return `/sites/${entryId}/`;
}

export function publisherPath(publisherId: string): string {
  return `/publishers/${publisherId}/`;
}

/**
 * Maps a route path to its output file.
 *
 * A path ending in `/` becomes `<path>index.html`; anything else is written verbatim.
 */
export function outputFileFor(routePath: string): string {
  return routePath.endsWith('/') ? `${routePath}index.html`.slice(1) : routePath.slice(1);
}

export const STATIC_ROUTES = {
  home: '/',
  getStarted: '/guides/get-started/',
  publish: '/guides/publish/',
  troubleshooting: '/guides/troubleshooting/',
  privacy: '/privacy/',
} as const;
