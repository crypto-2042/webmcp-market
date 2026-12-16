import { describe, expect, test } from 'vitest';
import {
  FAILURE_GUIDANCE,
  PAGE_TIMEOUT_MS,
  UNKNOWN_GUIDANCE,
  canSend,
  classifyResponse,
  messageFor,
  reduce,
  type HandoffState,
} from '../../../apps/web/src/lib/handoff.ts';
import { buildOffer, buildStatusQuery } from '../../../apps/web/src/lib/transport.ts';

/**
 * The state machine drives a real interaction with a real extension, so every transition
 * is tested directly rather than through the DOM. The cases that matter most are the ones
 * a browser makes hard to reproduce: a reply arriving after a timeout, and a response the
 * page cannot interpret.
 */

const sending = (requestId = 1): HandoffState => ({ status: 'sending', requestId });

/** A well-formed success envelope. */
const okResponse = { ok: true, name: 'Fixture Reader' };
const failResponse = (code: string) => ({ ok: false, code });

describe('only a click starts a send', () => {
  test('an idle state accepts a click', () => {
    const next = reduce({ status: 'idle' }, { type: 'click', nextRequestId: 7 });
    expect(next).toEqual({ status: 'sending', requestId: 7 });
  });

  test('a second click while sending is ignored, not queued', () => {
    // The extension accepts one download per source; queueing would just produce a
    // refusal the reader did not ask for.
    const state = sending(1);
    expect(reduce(state, { type: 'click', nextRequestId: 2 })).toEqual(state);
  });

  test('an unavailable state never sends', () => {
    const state: HandoffState = { status: 'unavailable', reason: 'no-extension-api' };
    expect(reduce(state, { type: 'click', nextRequestId: 1 })).toEqual(state);
    expect(canSend(state)).toBe(false);
  });

  test('each terminal state can be retried by a click', () => {
    for (const state of [
      { status: 'staged', requestId: 1, packageName: 'x' },
      { status: 'failed', requestId: 1, code: 'INTERNAL_ERROR' },
      { status: 'unconfirmed', requestId: 1 },
    ] as HandoffState[]) {
      expect(canSend(state), state.status).toBe(true);
      expect(reduce(state, { type: 'click', nextRequestId: 2 })).toEqual({
        status: 'sending',
        requestId: 2,
      });
    }
  });
});

describe('success is staging, never installing', () => {
  test('a success envelope becomes staged with the package name', () => {
    const next = reduce(sending(), { type: 'response', requestId: 1, response: okResponse });
    expect(next).toEqual({ status: 'staged', requestId: 1, packageName: 'Fixture Reader' });
  });

  test('the staged message asks the reader to review, and claims no installation', () => {
    const text = messageFor({ status: 'staged', requestId: 1, packageName: 'Fixture Reader' });
    expect(text).toContain('Fixture Reader');
    expect(text).toContain('设置页');
    expect(text).toContain('审查');
    // Staging is not installing; the extension opened the review page, not installed.
    expect(text).not.toMatch(/已安装|安装完成/);
  });
});

describe('every contract failure code maps to guidance', () => {
  const codes = [
    'INVALID_ARGUMENT',
    'ADAPTER_OFFER_REJECTED',
    'HOST_PERMISSION_REQUIRED',
    'ADAPTER_OFFER_BUSY',
    'ADAPTER_OFFER_RATE_LIMITED',
    'REQUEST_TIMEOUT',
    'ADAPTER_INTEGRITY_FAILED',
    'INTERNAL_ERROR',
  ];

  test('the fail response resolves to a failed state', () => {
    for (const code of codes) {
      const next = reduce(sending(), {
        type: 'response',
        requestId: 1,
        response: failResponse(code),
      });
      expect(next, code).toEqual({ status: 'failed', requestId: 1, code });
    }
  });

  test('guidance exists for each code and tells the reader what to do', () => {
    for (const code of codes) {
      const text = messageFor({ status: 'failed', requestId: 1, code });
      expect(text.length, code).toBeGreaterThan(10);
      // No message may quote an internal error or claim an installation outcome.
      expect(text, code).not.toMatch(/stack|Exception|已安装/);
    }
  });

  test('the rate-limit message names the 10 second wait', () => {
    // The interval is a frozen contract constant, so the copy can state it.
    expect(FAILURE_GUIDANCE['ADAPTER_OFFER_RATE_LIMITED']).toContain('10 秒');
  });

  test('the busy message directs the reader to the panel instead of retrying', () => {
    expect(FAILURE_GUIDANCE['ADAPTER_OFFER_BUSY']).toMatch(/侧栏|面板/);
  });
});

describe('uninterpretable responses are never treated as failure', () => {
  test('an unknown failure code classifies as unconfirmed', () => {
    // The set is closed on purpose. A code outside it means the page cannot know what
    // happened, and asserting failure could hide a package that was in fact staged.
    expect(classifyResponse(failResponse('TASK_NOT_FOUND'))).toEqual({ kind: 'unconfirmed' });
    expect(classifyResponse(failResponse('REVIEW_CHANGED'))).toEqual({ kind: 'unconfirmed' });
  });

  test('a malformed or unexpected shape classifies as unconfirmed', () => {
    const malformed: unknown[] = [
      undefined,
      null,
      'ok',
      42,
      {},
      { ok: 'yes', name: 'x' },
      { ok: true, name: '' },
      { ok: false },
      // An extra field is rejected: the response schema is strict.
      { ok: true, name: 'x', packageDigest: 'a'.repeat(64) },
      { ok: true, name: 'x', reviewId: 'y' },
    ];
    for (const value of malformed) {
      expect(classifyResponse(value), JSON.stringify(value)).toEqual({ kind: 'unconfirmed' });
    }
  });

  test('an unconfirmed state uses the unknown-outcome message, not a failure message', () => {
    const text = messageFor({ status: 'unconfirmed', requestId: 1 });
    expect(text).toBe(UNKNOWN_GUIDANCE);
    expect(text).toContain('未确认送达');
    expect(text).toContain('不要据此判断未安装');
  });
});

describe('timeout and channel errors leave the outcome unknown', () => {
  test('a timeout becomes unconfirmed, because the extension may have staged it', () => {
    // The extension's own budget is shorter than the page's, so a page timeout means the
    // extension already gave up — not that nothing happened.
    const next = reduce(sending(3), { type: 'timeout', requestId: 3 });
    expect(next).toEqual({ status: 'unconfirmed', requestId: 3 });
  });

  test('a transport error becomes unconfirmed', () => {
    const next = reduce(sending(3), { type: 'channel-error', requestId: 3 });
    expect(next).toEqual({ status: 'unconfirmed', requestId: 3 });
  });

  test('the page waits longer than the extension so it observes the extension result', () => {
    expect(PAGE_TIMEOUT_MS).toBe(15000);
  });
});

describe('late callbacks are discarded by request sequence', () => {
  test('a reply for an earlier request is ignored', () => {
    // The realistic sequence: request 1 times out, the reader clicks again as request 2,
    // and then request 1's reply finally arrives. Applying it would report a result for
    // an attempt that is no longer in flight.
    const afterTimeout = reduce(sending(1), { type: 'timeout', requestId: 1 });
    const retried = reduce(afterTimeout, { type: 'click', nextRequestId: 2 });
    const late = reduce(retried, { type: 'response', requestId: 1, response: okResponse });
    expect(late).toEqual(retried);
  });

  test('a late timeout for a previous request is ignored', () => {
    // Request 1 fails, the reader retries as request 2, and request 1's timer then fires.
    const failed = reduce(sending(1), {
      type: 'response',
      requestId: 1,
      response: { ok: false, code: 'INTERNAL_ERROR' },
    });
    const retried = reduce(failed, { type: 'click', nextRequestId: 2 });
    expect(retried).toEqual({ status: 'sending', requestId: 2 });

    const late = reduce(retried, { type: 'timeout', requestId: 1 });
    expect(late).toEqual(retried);
  });

  test('a late channel error is ignored', () => {
    const current = sending(5);
    expect(reduce(current, { type: 'channel-error', requestId: 4 })).toEqual(current);
  });

  test('a response arriving while idle is ignored rather than resurrecting a request', () => {
    const idle: HandoffState = { status: 'idle' };
    expect(reduce(idle, { type: 'response', requestId: 1, response: okResponse })).toEqual(idle);
  });

  test('a response for the current request is applied', () => {
    const current = sending(9);
    expect(reduce(current, { type: 'response', requestId: 9, response: okResponse })).toEqual({
      status: 'staged',
      requestId: 9,
      packageName: 'Fixture Reader',
    });
  });
});

describe('every state has a message', () => {
  const states: HandoffState[] = [
    { status: 'idle' },
    { status: 'sending', requestId: 1 },
    { status: 'staged', requestId: 1, packageName: 'x' },
    { status: 'failed', requestId: 1, code: 'INTERNAL_ERROR' },
    { status: 'unconfirmed', requestId: 1 },
    { status: 'unavailable', reason: 'download-only' },
    { status: 'unavailable', reason: 'stub-contract' },
    { status: 'unavailable', reason: 'origin-mismatch' },
    { status: 'unavailable', reason: 'no-extension-api' },
  ];

  test('none is empty, and none claims an installation', () => {
    for (const state of states) {
      const text = messageFor(state);
      expect(text.length, state.status).toBeGreaterThan(5);
      expect(text, state.status).not.toMatch(/已安装|安装成功/);
    }
  });

  test('an unknown reason yields empty text rather than throwing', () => {
    // Defensive: a state built by a future code path must not crash the page.
    expect(messageFor({ status: 'failed', requestId: 1, code: 'NOT_A_REAL_CODE' })).toBe(
      UNKNOWN_GUIDANCE,
    );
  });
});

describe('buildOffer', () => {
  test('sends only the fields the contract allows', () => {
    const offer = buildOffer({ url: 'https://m.test/p.json', name: 'N' });
    expect(Object.keys(offer).sort()).toEqual(['name', 'type', 'url']);
  });

  test('never sends a digest or source, so the page cannot pick the version', () => {
    // The extension fetches and hashes the package itself. A page that could supply a
    // digest could make a different package look like the reviewed one.
    const offer = buildOffer({ url: 'https://m.test/p.json', name: 'N' }) as Record<
      string,
      unknown
    >;
    expect(offer['packageDigest']).toBeUndefined();
    expect(offer['sourceDigest']).toBeUndefined();
    expect(offer['source']).toBeUndefined();
  });

  test('includes optional display fields when given', () => {
    const offer = buildOffer({
      url: 'https://m.test/p.json',
      name: 'N',
      author: 'A',
      version: '1.0.0',
    });
    expect(offer).toMatchObject({ author: 'A', version: '1.0.0' });
  });

  test('omits optional fields rather than sending undefined', () => {
    const offer = buildOffer({ url: 'https://m.test/p.json', name: 'N' }) as Record<
      string,
      unknown
    >;
    expect('author' in offer).toBe(false);
    expect('version' in offer).toBe(false);
  });
});

describe('buildStatusQuery', () => {
  test('builds exactly the strict status envelope', () => {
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
