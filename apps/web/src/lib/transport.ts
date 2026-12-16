import {
  ADAPTER_OFFER_PAGE_TIMEOUT_MS,
  ADAPTER_STATUS_TIMEOUT_MS,
  MARKETPLACE_BRIDGE_CHANNEL,
  MarketplaceBridgeOfferRequestSchema,
  MarketplaceBridgeOfferResponseSchema,
  MarketplaceBridgeReadyEventSchema,
  MarketplaceBridgeStatusRequestSchema,
  MarketplaceBridgeStatusResponseSchema,
  AdapterStatusQuerySchema,
  safeParse,
  type AdapterOffer,
  type AdapterOfferResponse,
  type AdapterStatusQuery,
  type AdapterStatusResponse,
  type MarketplaceBridgeOfferRequest,
  type MarketplaceBridgeStatusRequest,
} from './contracts.ts';

/**
 * The open `window.postMessage` bridge.
 *
 * The page no longer knows or accepts a Chrome extension id. Any compatible client —
 * the official extension, an unpacked fork, or another WebMCP client — injects an
 * isolated-world bridge on `<origin>/adapters/*`, announces a per-page `providerId`, and
 * answers these envelopes. The page and every client share one channel constant and the
 * upstream schemas, so there is no second wire contract.
 *
 * Everything here is same-window and same-origin: `postMessage` targets
 * `window.location.origin` (never `'*'`), and incoming messages are accepted only when
 * `event.source === window` and `event.origin === window.location.origin`. Those two
 * checks are what stop a cross-origin frame or a lookalike window from driving the page.
 */

export interface DiscoveredProviderStatus {
  readonly providerId: string;
  readonly clientName: string;
  /** The validated `adapter.status` payload, not the bridge envelope. */
  readonly response: AdapterStatusResponse;
}

export interface DiscoverStatusOptions {
  /** Overall wait for a first response. Defaults to the shared 3000 ms contract. */
  readonly timeoutMs?: number | undefined;
  /** After the first response, how long to keep collecting additional clients. */
  readonly collectWindowMs?: number | undefined;
}

export interface SendOptions {
  /** Target one discovered client. Omitted only when no discovery happened. */
  readonly providerId?: string | undefined;
}

export interface ProviderReadyEvent {
  readonly providerId: string;
  readonly clientName: string;
}

export interface HandoffTransport {
  /**
   * Asks every compatible client on the page for this one adapter's status.
   *
   * The request omits `providerId`, so each client answers for itself. Resolves with at
   * most one entry per provider (duplicates are ignored), or an empty list when no client
   * answers within the timeout. It never rejects for a missing client: "nobody answered"
   * is a valid discovery result the UI maps to the install-the-extension state.
   */
  discoverStatus(
    query: AdapterStatusQuery,
    options?: DiscoverStatusOptions,
  ): Promise<readonly DiscoveredProviderStatus[]>;

  /**
   * Sends one offer, optionally to a specific client.
   *
   * Resolves with the validated `AdapterOfferResponse` payload so the existing handoff
   * state machine can classify it. Rejects only when no matching response arrives; a
   * structured refusal is a resolved `{ok:false}` payload.
   */
  send(offer: AdapterOffer, options?: SendOptions): Promise<unknown>;

  /**
   * Subscribes to client `ready` announcements, for a client injected after hydration or
   * reloaded by the browser. Returns an unsubscribe function.
   */
  onReady?(listener: (event: ProviderReadyEvent) => void): () => void;
}

/**
 * The minimum of a window this transport uses.
 *
 * Narrowing it (rather than touching the global directly) is what makes the transport
 * testable in Node without a DOM: tests provide a small fake with the same shape.
 */
export interface BridgeMessageEvent {
  readonly data: unknown;
  readonly origin: string;
  readonly source: unknown;
}

export interface MessageWindow {
  readonly location: { readonly origin: string };
  postMessage(message: unknown, targetOrigin: string): void;
  addEventListener(type: 'message', listener: (event: BridgeMessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: BridgeMessageEvent) => void): void;
}

export class TransportError extends Error {}

let requestSequence = 0;

function newRequestId(): string {
  requestSequence += 1;
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID();
  return `market-${Date.now().toString(36)}-${requestSequence.toString(36)}`;
}

function isTrusted(event: BridgeMessageEvent, target: MessageWindow): boolean {
  return event.source === target && event.origin === target.location.origin;
}

/**
 * Builds a transport bound to one window.
 *
 * Exported so unit tests can drive the exact state machine with a fake window; production
 * uses `getPostMessageTransport()`, which binds the real one.
 */
export function createPostMessageTransport(target: MessageWindow): HandoffTransport {
  return {
    discoverStatus(query, options = {}) {
      const timeoutMs = options.timeoutMs ?? ADAPTER_STATUS_TIMEOUT_MS;
      const collectWindowMs = options.collectWindowMs ?? 120;
      const requestId = newRequestId();
      const request: MarketplaceBridgeStatusRequest = {
        channel: MARKETPLACE_BRIDGE_CHANNEL,
        direction: 'page-to-extension',
        requestId,
        payload: query,
      };

      // Build through the shared schema too: an invalid query is never put on the wire.
      if (!safeParse(MarketplaceBridgeStatusRequestSchema, request).success) {
        return Promise.resolve([]);
      }

      return new Promise<readonly DiscoveredProviderStatus[]>((resolve) => {
        const providers = new Map<string, DiscoveredProviderStatus>();
        let settled = false;
        let collectTimer: ReturnType<typeof setTimeout> | undefined;

        const finish = (): void => {
          if (settled) return;
          settled = true;
          if (collectTimer !== undefined) clearTimeout(collectTimer);
          clearTimeout(deadlineTimer);
          target.removeEventListener('message', onMessage);
          resolve([...providers.values()]);
        };

        const onMessage = (event: BridgeMessageEvent): void => {
          if (!isTrusted(event, target)) return;
          const parsed = safeParse(MarketplaceBridgeStatusResponseSchema, event.data);
          if (!parsed.success) return;
          const response = parsed.output;
          if (response.requestId !== requestId) return;
          if (providers.has(response.providerId)) return;

          providers.set(response.providerId, {
            providerId: response.providerId,
            clientName: response.clientName,
            response: response.payload,
          });

          // Start the collection window on the first valid answer. With several forks
          // installed, the later answers arrive within a few milliseconds; the window is
          // deliberately short so the UI does not wait the full 3 seconds.
          if (providers.size === 1) {
            if (collectWindowMs <= 0) {
              finish();
              return;
            }
            collectTimer = setTimeout(finish, collectWindowMs);
          }
        };

        target.addEventListener('message', onMessage);
        const deadlineTimer = setTimeout(finish, Math.max(0, timeoutMs));
        try {
          target.postMessage(request, target.location.origin);
        } catch {
          finish();
        }
      });
    },

    send(offer, options = {}) {
      const requestId = newRequestId();
      const providerId = options.providerId;
      const request: MarketplaceBridgeOfferRequest = {
        channel: MARKETPLACE_BRIDGE_CHANNEL,
        direction: 'page-to-extension',
        requestId,
        ...(providerId === undefined ? {} : { providerId }),
        payload: offer,
      };

      if (!safeParse(MarketplaceBridgeOfferRequestSchema, request).success) {
        return Promise.reject(new TransportError('INVALID_OFFER_REQUEST'));
      }

      return new Promise<unknown>((resolve, reject) => {
        let settled = false;

        const finish = (response: AdapterOfferResponse | undefined): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          target.removeEventListener('message', onMessage);
          if (response === undefined) reject(new TransportError('NO_PROVIDER_RESPONSE'));
          else resolve(response);
        };

        const onMessage = (event: BridgeMessageEvent): void => {
          if (!isTrusted(event, target)) return;
          const parsed = safeParse(MarketplaceBridgeOfferResponseSchema, event.data);
          if (!parsed.success) return;
          const response = parsed.output;
          if (response.requestId !== requestId) return;
          // A targeted offer is answered only by the client it named. This is what keeps
          // a second installed client from replying to an offer meant for the first.
          if (providerId !== undefined && response.providerId !== providerId) return;
          finish(response.payload);
        };

        target.addEventListener('message', onMessage);
        const timer = setTimeout(() => finish(undefined), ADAPTER_OFFER_PAGE_TIMEOUT_MS);
        try {
          target.postMessage(request, target.location.origin);
        } catch {
          finish(undefined);
        }
      });
    },

    onReady(listener) {
      const onMessage = (event: BridgeMessageEvent): void => {
        if (!isTrusted(event, target)) return;
        const parsed = safeParse(MarketplaceBridgeReadyEventSchema, event.data);
        if (!parsed.success) return;
        listener({ providerId: parsed.output.providerId, clientName: parsed.output.clientName });
      };
      target.addEventListener('message', onMessage);
      return () => target.removeEventListener('message', onMessage);
    },
  };
}

let singleton: HandoffTransport | undefined;

/**
 * The production transport, bound lazily so importing this module in Node (unit tests,
 * static generation helpers) never touches `window`.
 */
export function getPostMessageTransport(): HandoffTransport {
  singleton ??= createPostMessageTransport(window);
  return singleton;
}

/**
 * Builds the request envelope.
 *
 * Only the four fields the contract allows. In particular there is no digest and no
 * source: the extension fetches and hashes the package itself, so the page cannot
 * influence what is installed or what the review presents as verified.
 *
 * `name`, `author` and `version` are display-only hints and are never treated as
 * authoritative by the extension.
 */
export function buildOffer(input: {
  readonly url: string;
  readonly name: string;
  readonly author?: string | undefined;
  readonly version?: string | undefined;
}): AdapterOffer {
  return {
    type: 'adapter.offer',
    url: input.url,
    name: input.name,
    ...(input.author === undefined ? {} : { author: input.author }),
    ...(input.version === undefined ? {} : { version: input.version }),
  };
}

/**
 * Builds the detail-page status query.
 *
 * The shared schema is the validator, not a hand-written check, so the page constructs
 * exactly the envelope the extension parses (including its branded `AdapterId`). A
 * malformed id returns `undefined` and the caller skips the probe rather than sending a
 * query the extension would reject.
 */
export function buildStatusQuery(adapterId: string): AdapterStatusQuery | undefined {
  const parsed = safeParse(AdapterStatusQuerySchema, { type: 'adapter.status', adapterId });
  return parsed.success ? parsed.output : undefined;
}
