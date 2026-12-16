import { currentModelContext, registerModelTool, type ModelContextApi } from './model-context.ts';

/**
 * The adapter detail page's one action tool.
 *
 * A reader can open an adapter's declared target site from the "适用网站" card. This tool
 * performs that same interaction for an agent: it finds the generator-rendered site link
 * and clicks it, so both paths open the same URL in a new tab.
 *
 * Design boundaries:
 *
 * - It is page-scoped. Registration only happens when the page contains at least one
 *   `data-site-open` link, which the generator emits only on adapter detail pages from a
 *   validated package origin. Other routes never see a tool that does nothing.
 *
 * - It is not read-only. Activating the link opens an external site, which is a side
 *   effect, so the registration carries `readOnlyHint: false` rather than misdescribing
 *   the call as a read.
 *
 * - It does not install, download or inspect anything. The click is the whole action; the
 *   tool never asks the extension, storage or the DOM whether an adapter is installed.
 *
 * - The caller cannot supply a URL. The `site` argument is an enum built from the links
 *   the page already rendered, and the tool clicks one of those elements; it never opens
 *   an address from its arguments.
 */

/** Where a site-selection attempt landed. Pure, so it is testable without a DOM. */
export type SiteSelection =
  | { readonly ok: true; readonly origin: string }
  | {
      readonly ok: false;
      readonly reason: 'no_site' | 'unknown_site';
      readonly available: readonly string[];
    };

/**
 * Picks the site to open.
 *
 * No argument means the first declared site, which is the same order the page lists. An
 * unknown name is rejected instead of falling back to the first: answering with a site
 * the caller did not ask for would make a mistyped origin look successful.
 */
export function selectSite(
  available: readonly string[],
  requested: string | undefined,
): SiteSelection {
  const first = available[0];
  if (first === undefined) return { ok: false, reason: 'no_site', available };
  const candidate = requested ?? first;
  if (available.includes(candidate)) return { ok: true, origin: candidate };
  return { ok: false, reason: 'unknown_site', available };
}

interface SiteButton {
  /** The validated origin the generator wrote beside the link. */
  readonly origin: string;
  readonly element: HTMLAnchorElement;
}

/**
 * Reads the site links the generator emitted.
 *
 * Every check here is defensive: the page is static and the generator controls the
 * markup, but the tool should still refuse an element that is not an HTTP(S) new-tab
 * anchor, or whose declared origin disagrees with its own href.
 */
function readSiteButtons(): SiteButton[] {
  const buttons: SiteButton[] = [];
  for (const element of document.querySelectorAll<HTMLAnchorElement>('a[data-site-open]')) {
    if (!(element instanceof HTMLAnchorElement)) continue;
    if (element.target !== '_blank') continue;

    let url: URL;
    try {
      url = new URL(element.href);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;

    const declared = element.dataset['siteOrigin'];
    if (declared === undefined || declared === '' || declared !== url.origin) continue;
    buttons.push({ origin: declared, element });
  }
  return buttons;
}

function uniqueOrigins(buttons: readonly SiteButton[]): string[] {
  return [...new Set(buttons.map((button) => button.origin))];
}

/** Registers the action tool when this page has site links and WebMCP is present. */
export function registerSiteActionTools(): boolean {
  const context: ModelContextApi | undefined = currentModelContext();
  if (context === undefined) return false;

  const buttons = readSiteButtons();
  if (buttons.length === 0) return false;
  const origins = uniqueOrigins(buttons);

  registerModelTool(context, {
    name: 'open_target_site',
    description:
      'Attempt to open this adapter’s declared target website in a new browser tab by ' +
      'activating the site link shown on this page. The result distinguishes a dispatched ' +
      'click from an actually opened tab: opening is unconfirmed because the browser may ' +
      'block an unattended popup. The call does not download, install or modify the adapter, ' +
      'and it never inspects extension or task state. Only adapter detail pages that declare ' +
      'a target site expose this tool.',
    inputSchema: {
      type: 'object',
      properties: {
        site: {
          type: 'string',
          enum: origins,
          description:
            'The exact origin to activate, as listed on this page. Omit it to activate the first ' +
            'declared site.',
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
    execute(args: Record<string, unknown>): unknown {
      // Read the links again at call time rather than trusting the registration snapshot.
      // The page does not mutate them, but a tool should act on what is on the page now.
      const current = readSiteButtons();
      const available = uniqueOrigins(current);
      const rawSite: unknown = args['site'];
      if (rawSite !== undefined && typeof rawSite !== 'string') {
        return {
          status: 'invalid_site',
          reason: 'invalid_site',
          detail: 'site must be one of the origin strings listed in the schema.',
          availableSites: available,
        };
      }
      const selection = selectSite(available, rawSite);

      if (!selection.ok) {
        return {
          status: selection.reason,
          reason: selection.reason,
          detail:
            selection.reason === 'no_site'
              ? 'This page no longer contains a target-site link.'
              : `No target site matches "${String(rawSite)}".`,
          availableSites: selection.available,
        };
      }

      const target = current.find((button) => button.origin === selection.origin);
      if (target === undefined) {
        return {
          status: 'no_site',
          reason: 'no_site',
          detail: 'The selected target-site link is no longer on the page.',
          availableSites: available,
        };
      }

      const diagnostics = {
        visibilityState: document.visibilityState,
        hasFocus: document.hasFocus(),
        userActivation: navigator.userActivation.isActive,
        hasBeenActive: navigator.userActivation.hasBeenActive,
      };

      // Leave the real link keyboard-accessible if Chrome blocks the unattended click.
      if (!diagnostics.userActivation) target.element.focus();
      target.element.click();

      return {
        status: 'click_dispatched',
        opened: 'unconfirmed',
        site: selection.origin,
        clicked: true,
        diagnostics,
        availableSites: available,
        note: 'The link was clicked. Opening a new tab is unconfirmed. If no tab appeared, the user can activate the site link manually. Do not retry automatically.',
      };
    },
  });

  return true;
}
