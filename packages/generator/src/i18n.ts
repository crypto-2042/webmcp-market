import { AsyncLocalStorage } from 'node:async_hooks';

// Keep concurrent builds isolated. Standalone renderers default to Chinese.
export const locale = new AsyncLocalStorage<'zh-CN' | 'en'>();

export function t(zh: string, en: string): string {
  return locale.getStore() === 'en' ? en : zh;
}

export function englishPath(path: string): string {
  // The extension injects the marketplace bridge only under /adapters/*.
  return path.startsWith('/adapters/') ? path + 'en/' : '/en' + path;
}

export function localizedPath(path: string): string {
  return t(path, englishPath(path));
}
