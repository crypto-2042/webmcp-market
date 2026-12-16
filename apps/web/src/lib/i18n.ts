// Match the static document on the first render, including without browser preferences.
export function t(zh: string, en: string): string {
  return typeof document !== 'undefined' && document.documentElement.lang === 'en' ? en : zh;
}
