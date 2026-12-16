import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  MARKETPLACE_BRIDGE_CHANNEL,
  type AdapterStatusQuery,
} from '../../../apps/web/src/lib/contracts.ts';
import {
  TransportError,
  buildStatusQuery,
  createPostMessageTransport,
  type BridgeMessageEvent,
  type MessageWindow,
} from '../../../apps/web/src/lib/transport.ts';

/**
 * The same-origin postMessage transport.
 *
 * A fake window stands in for the page: it records exactly what the transport posted and
 * lets a test deliver responses with a chosen origin, source, requestId and shape. That is
 * how the security checks — source, origin, channel, direction, requestId, providerId —
 * are tested directly rather than inferred from a browser run.
 */

const ORIGIN = 'https://market.test';

interface WindowHarness {
  readonly target: MessageWindow;
  readonly sent: { message: unknown; targetOrigin: string }[];
  dispatch(data: unknown, options?: { readonly origin?: string; readonly source?: unknown }): void;
  listenerCount(): number;
}

function makeWindow(origin = ORIGIN): WindowHarness {
  const listeners = new Set<(event: BridgeMessageEvent) => void>();
  const sent: { message: unknown; targetOrigin: string }[] = [];
  const target: MessageWindow = {
    location: { origin },
    postMessage(message, targetOrigin) {
      sent.push({ message, targetOrigin });
    },
    addEventListener(type, listener) {
      if (type === 'message') listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'message') listeners.delete(listener);
    },
  };
  return {
    target,
    sent,
    dispatch(data, options) {
      const event: BridgeMessageEvent = {
        data,
        origin: options?.origin ?? origin,
        source: options?.source ?? target,
      };
      for (const listener of [...listeners]) listener(event);
    },
    listenerCount: () => listeners.size,
  };
}

function query(): AdapterStatusQuery {
  const built = buildStatusQuery('fixture-reader');
  if (built === undefined) throw new Error('fixture-reader must be a valid adapter id');
  return built;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw new Error('expected an object');
  return value as Record<string, unknown>;
}

function requestIdOf(harness: WindowHarness, index = 0): string {
  const request = record(harness.sent[index]?.message);
  const requestId = request['requestId'];
  if (typeof requestId !== 'string') throw new Error('missing requestId');
  return requestId;
}

const statusPayload = (installed: unknown = null) => ({
  ok: true,
  extensionVersion: '0.8.0',
  downloadPermission: true,
  installed,
});

function statusResponse(
  requestId: string,
  providerId: string,
  clientName: string,
  payload: unknown = statusPayload(),
): Record<string, unknown> {
  return {
    channel: MARKETPLACE_BRIDGE_CHANNEL,
    direction: 'extension-to-page',
    requestId,
    providerId,
    clientName,
    payload,
  };
}

function offerResponse(
  requestId: string,
  providerId: string,
  payload: unknown = { ok: true, name: 'Fixture Reader' },
): Record<string, unknown> {
  return {
    channel: MARKETPLACE_BRIDGE_CHANNEL,
    direction: 'extension-to-page',
    requestId,
    providerId,
    clientName: 'AgentTabset',
    payload,
  };
}

let harness: WindowHarness;

beforeEach(() => {
  harness = makeWindow();
});

describe('discoverStatus', () => {
  test('posts a strict status request with no providerId and the page origin as target', async () => {
    const transport = createPostMessageTransport(harness.target);
    const pending = transport.discoverStatus(query(), { timeoutMs: 5, collectWindowMs: 0 });
    const request = record(harness.sent[0]?.message);

    expect(harness.sent[0]?.targetOrigin).toBe(ORIGIN);
    expect(harness.sent[0]?.targetOrigin).not.toBe('*');
    expect(request).toMatchObject({
      channel: 'webmcp-marketplace-v1',
      direction: 'page-to-extension',
      payload: { type: 'adapter.status', adapterId: 'fixture-reader' },
    });
    expect('providerId' in request).toBe(false);
    expect(typeof request['requestId']).toBe('string');

    await pending;
  });

  test('one answer is returned with its provider identity and payload', async () => {
    const transport = createPostMessageTransport(harness.target);
    const pending = transport.discoverStatus(query(), { timeoutMs: 100, collectWindowMs: 0 });
    const requestId = requestIdOf(harness);
    harness.dispatch(statusResponse(requestId, 'p1', 'AgentTabset'));

    expect(await pending).toEqual([
      {
        providerId: 'p1',
        clientName: 'AgentTabset',
        response: statusPayload(),
      },
    ]);
  });

  test('two clients are both collected inside the short window', async () => {
    const transport = createPostMessageTransport(harness.target);
    const pending = transport.discoverStatus(query(), { timeoutMs: 500, collectWindowMs: 30 });
    const requestId = requestIdOf(harness);

    harness.dispatch(statusResponse(requestId, 'p1', 'AgentTabset'));
    setTimeout(() => harness.dispatch(statusResponse(requestId, 'p2', 'My Fork')), 5);

    const result = await pending;
    expect(result.map((item) => item.providerId)).toEqual(['p1', 'p2']);
  });

  test('zero answers resolves empty after the timeout, not an error', async () => {
    const transport = createPostMessageTransport(harness.target);
    const result = await transport.discoverStatus(query(), { timeoutMs: 5, collectWindowMs: 0 });
    expect(result).toEqual([]);
  });

  test('a duplicate providerId is answered once', async () => {
    const transport = createPostMessageTransport(harness.target);
    const pending = transport.discoverStatus(query(), { timeoutMs: 100, collectWindowMs: 10 });
    const requestId = requestIdOf(harness);
    harness.dispatch(statusResponse(requestId, 'p1', 'AgentTabset'));
    harness.dispatch(statusResponse(requestId, 'p1', 'AgentTabset duplicate'));
    expect((await pending).map((item) => item.clientName)).toEqual(['AgentTabset']);
  });

  test('ignores wrong origin, wrong source, wrong channel, direction and requestId', async () => {
    const transport = createPostMessageTransport(harness.target);
    const pending = transport.discoverStatus(query(), { timeoutMs: 100, collectWindowMs: 0 });
    const requestId = requestIdOf(harness);

    harness.dispatch(statusResponse(requestId, 'evil', 'Evil'), { origin: 'https://evil.test' });
    harness.dispatch(statusResponse(requestId, 'evil', 'Evil'), { source: {} });
    harness.dispatch({ ...statusResponse(requestId, 'evil', 'Evil'), channel: 'other' });
    harness.dispatch({
      ...statusResponse(requestId, 'evil', 'Evil'),
      direction: 'page-to-extension',
    });
    harness.dispatch(statusResponse('other-request', 'evil', 'Evil'));
    harness.dispatch({ ...statusResponse(requestId, 'evil', 'Evil'), extra: true });

    harness.dispatch(statusResponse(requestId, 'p1', 'AgentTabset'));
    expect(await pending).toEqual([
      { providerId: 'p1', clientName: 'AgentTabset', response: statusPayload() },
    ]);
  });

  test('removes its listener when it settles', async () => {
    const transport = createPostMessageTransport(harness.target);
    const pending = transport.discoverStatus(query(), { timeoutMs: 100, collectWindowMs: 0 });
    expect(harness.listenerCount()).toBe(1);
    harness.dispatch(statusResponse(requestIdOf(harness), 'p1', 'AgentTabset'));
    await pending;
    expect(harness.listenerCount()).toBe(0);
  });
});

describe('send', () => {
  test('addresses the selected provider and resolves the validated payload', async () => {
    const transport = createPostMessageTransport(harness.target);
    const pending = transport.send(
      { type: 'adapter.offer', url: 'https://market.test/p.json', name: 'N' },
      { providerId: 'p2' },
    );
    const request = record(harness.sent[0]?.message);
    expect(harness.sent[0]?.targetOrigin).toBe(ORIGIN);
    expect(request).toMatchObject({
      channel: 'webmcp-marketplace-v1',
      direction: 'page-to-extension',
      providerId: 'p2',
      payload: { type: 'adapter.offer', name: 'N' },
    });

    const requestId = requestIdOf(harness);
    harness.dispatch(offerResponse(requestId, 'p2'));
    expect(await pending).toEqual({ ok: true, name: 'Fixture Reader' });
  });

  test('ignores an answer from a different provider or request', async () => {
    const transport = createPostMessageTransport(harness.target);
    const pending = transport.send(
      { type: 'adapter.offer', url: 'https://market.test/p.json', name: 'N' },
      { providerId: 'p2' },
    );
    const requestId = requestIdOf(harness);

    harness.dispatch(offerResponse(requestId, 'p1'));
    harness.dispatch(offerResponse('other-request', 'p2'));
    harness.dispatch({ ...offerResponse(requestId, 'p2'), direction: 'page-to-extension' });
    harness.dispatch(offerResponse(requestId, 'p2', { ok: false, code: 'INTERNAL_ERROR' }));

    expect(await pending).toEqual({ ok: false, code: 'INTERNAL_ERROR' });
  });

  test('a structured failure is a resolved payload, not a transport error', async () => {
    const transport = createPostMessageTransport(harness.target);
    const pending = transport.send({ type: 'adapter.offer', url: 'https://m.test/p', name: 'N' });
    harness.dispatch(
      offerResponse(requestIdOf(harness), 'p1', { ok: false, code: 'ADAPTER_OFFER_BUSY' }),
    );
    expect(await pending).toEqual({ ok: false, code: 'ADAPTER_OFFER_BUSY' });
  });

  test('rejects after the page budget when no provider answers', async () => {
    vi.useFakeTimers();
    try {
      const transport = createPostMessageTransport(harness.target);
      const pending = transport.send({ type: 'adapter.offer', url: 'https://m.test/p', name: 'N' });
      const assertion = expect(pending).rejects.toBeInstanceOf(TransportError);
      await vi.advanceTimersByTimeAsync(15_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('onReady', () => {
  test('delivers validated ready events and unsubscribes', () => {
    const transport = createPostMessageTransport(harness.target);
    const events: { providerId: string; clientName: string }[] = [];
    const unsubscribe = transport.onReady?.((event) => events.push(event));

    harness.dispatch({
      channel: MARKETPLACE_BRIDGE_CHANNEL,
      direction: 'extension-to-page',
      event: 'ready',
      providerId: 'p2',
      clientName: 'My Fork',
    });
    harness.dispatch(
      {
        channel: MARKETPLACE_BRIDGE_CHANNEL,
        direction: 'extension-to-page',
        event: 'ready',
        providerId: 'evil',
        clientName: 'Evil',
      },
      { origin: 'https://evil.test' },
    );
    harness.dispatch({ event: 'ready' });

    expect(events).toEqual([{ providerId: 'p2', clientName: 'My Fork' }]);
    unsubscribe?.();
    harness.dispatch({
      channel: MARKETPLACE_BRIDGE_CHANNEL,
      direction: 'extension-to-page',
      event: 'ready',
      providerId: 'p3',
      clientName: 'Another',
    });
    expect(events).toHaveLength(1);
  });
});

describe('buildStatusQuery', () => {
  test('builds exactly the strict status payload', () => {
    expect(buildStatusQuery('fixture-reader')).toEqual({
      type: 'adapter.status',
      adapterId: 'fixture-reader',
    });
  });

  test('rejects an id the upstream schema would refuse instead of sending it', () => {
    for (const adapterId of ['', 'Fixture', 'a b', '../x', 'x'.repeat(101)]) {
      expect(buildStatusQuery(adapterId), adapterId).toBeUndefined();
    }
  });
});
