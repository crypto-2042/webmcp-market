/**
 * The shared contract surface.
 *
 * Re-exports from the generated entry rather than restating any schema. That entry is
 * either a re-export of the reviewed upstream revision or a labelled stub, and which one
 * it is matters: `HANDOFF_IS_STUB` tells the rest of the page whether a handoff action can
 * be offered at all.
 *
 * The page validates the extension's response with the *same* schema objects the extension
 * itself runs. A second, hand-written copy here would be a second opinion about what a
 * valid response is, which is exactly the drift this arrangement prevents.
 */
export {
  AdapterOfferResponseSchema,
  AdapterOfferSchema,
  AdapterOfferFailureCodeSchema,
  ADAPTER_OFFER_FAILURE_CODES,
  ADAPTER_OFFER_PAGE_TIMEOUT_MS,
  ADAPTER_OFFER_FETCH_TIMEOUT_MS,
  ADAPTER_STATUS_FAILURE_CODES,
  ADAPTER_STATUS_TIMEOUT_MS,
  AdapterStatusQuerySchema,
  AdapterStatusResponseSchema,
  compareAdapterVersions,
  parseMarketplaceDetailUrl,
  MARKETPLACE_BRIDGE_CHANNEL,
  MarketplaceBridgeStatusRequestSchema,
  MarketplaceBridgeOfferRequestSchema,
  MarketplaceBridgeRequestSchema,
  MarketplaceBridgeStatusResponseSchema,
  MarketplaceBridgeOfferResponseSchema,
  MarketplaceBridgeReadyEventSchema,
  HANDOFF_IS_STUB,
  safeParse,
} from '../../../../.generated/contracts/browser-entry.ts';

export type {
  AdapterOffer,
  AdapterOfferResponse,
  AdapterStatusQuery,
  AdapterStatusResponse,
  InstalledAdapterStatus,
  MarketplaceBridgeStatusRequest,
  MarketplaceBridgeOfferRequest,
  MarketplaceBridgeRequest,
  MarketplaceBridgeStatusResponse,
  MarketplaceBridgeOfferResponse,
  MarketplaceBridgeReadyEvent,
} from '../../../../.generated/contracts/browser-entry.ts';

/** Where the site was built to run, and in which mode. */
export interface SiteBootstrap {
  readonly mode: 'download-only' | 'handoff';
  readonly siteOrigin: string | null;
  /**
   * Where to send a reader whose browser cannot reach the extension. Only a handoff-mode
   * build has one; it comes from the maintainer-controlled site config, never from the
   * URL or DOM.
   */
  readonly extensionInstallUrl: string | null;
}

/**
 * Reads the build-time bootstrap the generator embedded.
 *
 * A `<script type="application/json">` block rather than an executable inline script: the
 * site runs under `script-src 'self'` with no `'unsafe-inline'`, so an inline script would
 * be blocked, and relaxing the CSP to pass data would be the wrong trade.
 *
 * A missing or malformed block degrades to download-only rather than throwing: the page
 * must stay readable even if the bootstrap is absent.
 */
export function readBootstrap(): SiteBootstrap {
  const element = document.getElementById('market-bootstrap');
  if (element === null) {
    return { mode: 'download-only', siteOrigin: null, extensionInstallUrl: null };
  }
  try {
    const parsed: unknown = JSON.parse(element.textContent ?? '');
    if (typeof parsed !== 'object' || parsed === null) {
      return { mode: 'download-only', siteOrigin: null, extensionInstallUrl: null };
    }
    const mode = 'mode' in parsed && parsed.mode === 'handoff' ? 'handoff' : 'download-only';
    const siteOrigin =
      'siteOrigin' in parsed && typeof parsed.siteOrigin === 'string' ? parsed.siteOrigin : null;
    const extensionInstallUrl =
      'extensionInstallUrl' in parsed && typeof parsed.extensionInstallUrl === 'string'
        ? parsed.extensionInstallUrl
        : null;
    return { mode, siteOrigin, extensionInstallUrl };
  } catch {
    return { mode: 'download-only', siteOrigin: null, extensionInstallUrl: null };
  }
}
