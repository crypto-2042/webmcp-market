import { StrictMode, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';

// Imported from the entry so Vite emits a hashed stylesheet and lists it in the asset
// manifest, which is how the generator learns the real file name.
import './styles/tokens.css';
import './styles/base.css';

import { registerMarketplaceTools } from './lib/marketplace-tools.ts';
import { registerSiteActionTools } from './lib/site-action-tools.ts';

/**
 * Island hydration.
 *
 * Production pages are complete HTML: every entry, version and download link is present
 * before any script runs, so the catalog is readable with JavaScript disabled. React is
 * attached only to the elements marked `data-island`, and only to add behaviour.
 *
 * That constraint is why each island gets its own root rather than one root wrapping the
 * page. A single root would let React re-render text the server already emitted, and the
 * no-JavaScript and JavaScript renders could then disagree.
 */

type IslandProps = Record<string, unknown>;
type IslandModule = { default: ComponentType<IslandProps> };

/**
 * Loaded lazily so a page only downloads the islands it actually uses. The keys are the
 * `data-island` values the generator writes.
 */
const registry: Record<string, () => Promise<IslandModule>> = {
  'catalog-filters': () => import('./islands/CatalogFilters.tsx'),
  'handoff-button': () => import('./islands/HandoffButton.tsx'),
};

/**
 * Reads the props the generator embedded.
 *
 * The value is parsed, never evaluated: it arrives as a `data-props` attribute containing
 * JSON, so a malformed payload degrades that one island instead of executing anything or
 * breaking the page.
 */
function readProps(element: HTMLElement): IslandProps | undefined {
  const raw = element.dataset['props'];
  if (raw === undefined || raw === '') return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
    // JSON.parse returns `any`, so the object check above is what makes this a record.
    // Returning it directly would widen to `object`, which has no index signature.
    return Object.fromEntries(Object.entries(parsed));
  } catch {
    return undefined;
  }
}

async function hydrate(element: HTMLElement): Promise<void> {
  const name = element.dataset['island'];
  if (name === undefined) return;
  const load = registry[name];
  if (load === undefined) return; // An unknown island is skipped, not an error.
  const props = readProps(element);
  if (props === undefined) return;
  const { default: Island } = await load();
  createRoot(element).render(
    <StrictMode>
      <Island {...props} />
    </StrictMode>,
  );
}

function main(): void {
  const islands = document.querySelectorAll<HTMLElement>('[data-island]');
  for (const element of islands) {
    void hydrate(element);
  }

  // The catalog also exposes itself as a native WebMCP site, so an agent can search it
  // without scraping pages. Registration is best-effort: `document.modelContext` exists
  // only in a secure context in a browser that ships WebMCP, and its absence must not
  // affect anything else on the page.
  registerIndependently('catalog tools', registerMarketplaceTools);

  // Adapter detail pages additionally expose the site link as an action tool. It is
  // page-scoped: the function registers nothing when no generator-rendered site link
  // exists, so unrelated routes keep the two read-only catalog tools only.
  registerIndependently('site action tool', registerSiteActionTools);
}

/**
 * Keeps a broken or changed WebMCP surface from affecting the other tool set. Registration
 * is an enhancement; the page and the remaining tools must still work without it.
 */
function registerIndependently(label: string, register: () => unknown): void {
  try {
    register();
  } catch (error) {
    console.warn(`WebMCP ${label} registration failed`, error);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', main, { once: true });
} else {
  main();
}
