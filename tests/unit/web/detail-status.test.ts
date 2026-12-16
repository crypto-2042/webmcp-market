import { describe, expect, test } from 'vitest';
import {
  STATUS_PROBE_TIMEOUT_MS,
  classifyStatusResponse,
  deriveAdapterAction,
  probeExtensionStatus,
  probeMessage,
  providersToProbeState,
  selectProvider,
  selectedProvider,
  type ExtensionProbeState,
  type ProviderProbe,
} from '../../../apps/web/src/lib/detail-status.ts';
import { buildStatusQuery } from '../../../apps/web/src/lib/transport.ts';
import type { AdapterStatusQuery } from '../../../apps/web/src/lib/contracts.ts';

/**
 * The status probe is the only place the page reads local installation state, so every
 * branch is tested directly: the unit tests drive the pure state machine, and the e2e
 * suite separately proves the island wires it to the real same-origin postMessage bridge.
 *
 * W7 adds the multi-client case: several compatible clients (the official extension and a
 * fork, for example) may answer one discovery. Each answer is kept separately, and the
 * selector must not merge or lose them.
 */

const PAGE_VERSION = '1.0.0';
const PAGE_DIGEST = 'a'.repeat(64);

const installed = (
  overrides: Partial<{ version: string; packageDigest: string; enabled: boolean }> = {},
) => ({
  version: PAGE_VERSION,
  packageDigest: PAGE_DIGEST,
  enabled: true,
  ...overrides,
});

const okResponse = (value: {
  installed: unknown;
  downloadPermission?: boolean;
  extensionVersion?: string;
}) => ({
  ok: true,
  extensionVersion: value.extensionVersion ?? '0.8.0',
  downloadPermission: value.downloadPermission ?? true,
  installed: value.installed,
});

function provider(
  providerId: string,
  clientName: string,
  response: unknown = okResponse({ installed: null }),
): ProviderProbe {
  return {
    providerId,
    clientName,
    state: classifyStatusResponse({
      pageVersion: PAGE_VERSION,
      pageDigest: PAGE_DIGEST,
      response,
    }),
  };
}

function query(): AdapterStatusQuery {
  const built = buildStatusQuery('fixture-reader');
  if (built === undefined) throw new Error('fixture-reader must be a valid adapter id');
  return built;
}

describe('deriveAdapterAction', () => {
  test('no installed record means install', () => {
    expect(
      deriveAdapterAction({ pageVersion: PAGE_VERSION, pageDigest: PAGE_DIGEST, installed: null }),
    ).toEqual({
      kind: 'install',
    });
  });

  test('a newer page version means update, compared numerically', () => {
    // 1.10.0 is above 1.9.0 numerically. A lexicographic comparison would invert this.
    expect(
      deriveAdapterAction({
        pageVersion: '1.10.0',
        pageDigest: PAGE_DIGEST,
        installed: installed({ version: '1.9.0' }),
      }),
    ).toEqual({ kind: 'update', installedVersion: '1.9.0' });
  });

  test('a newer installed version means downgrade, not update', () => {
    expect(
      deriveAdapterAction({
        pageVersion: '1.0.0',
        pageDigest: PAGE_DIGEST,
        installed: installed({ version: '2.0.0' }),
      }),
    ).toEqual({ kind: 'downgrade', installedVersion: '2.0.0' });
  });

  test('same version with a different digest means reinstall', () => {
    expect(
      deriveAdapterAction({
        pageVersion: PAGE_VERSION,
        pageDigest: PAGE_DIGEST,
        installed: installed({ packageDigest: 'b'.repeat(64) }),
      }),
    ).toEqual({ kind: 'reinstall', installedVersion: PAGE_VERSION });
  });

  test('same version and digest means installed, preserving enabled state', () => {
    expect(
      deriveAdapterAction({
        pageVersion: PAGE_VERSION,
        pageDigest: PAGE_DIGEST,
        installed: installed(),
      }),
    ).toEqual({ kind: 'installed', installedVersion: PAGE_VERSION, enabled: true });
    expect(
      deriveAdapterAction({
        pageVersion: PAGE_VERSION,
        pageDigest: PAGE_DIGEST,
        installed: installed({ enabled: false }),
      }),
    ).toEqual({ kind: 'installed', installedVersion: PAGE_VERSION, enabled: false });
  });

  test('a disabled installed record with a matching digest is still installed', () => {
    // `enabled` is a property of the installed record, not a fourth comparison branch.
    expect(
      deriveAdapterAction({
        pageVersion: PAGE_VERSION,
        pageDigest: PAGE_DIGEST,
        installed: installed({ enabled: false }),
      }).kind,
    ).toBe('installed');
  });
});

describe('classifyStatusResponse', () => {
  test('a well-formed response with no installed record becomes install', () => {
    expect(
      classifyStatusResponse({
        pageVersion: PAGE_VERSION,
        pageDigest: PAGE_DIGEST,
        response: okResponse({ installed: null }),
      }),
    ).toEqual({
      status: 'ready',
      extensionVersion: '0.8.0',
      downloadPermission: true,
      action: { kind: 'install' },
    });
  });

  test('each action is derived from the installed record', () => {
    const cases: readonly [unknown, string][] = [
      [installed({ version: '0.9.0' }), 'update'],
      [installed({ version: '2.0.0' }), 'downgrade'],
      [installed({ packageDigest: 'b'.repeat(64) }), 'reinstall'],
      [installed(), 'installed'],
    ];

    for (const [record, kind] of cases) {
      const state = classifyStatusResponse({
        pageVersion: PAGE_VERSION,
        pageDigest: PAGE_DIGEST,
        response: okResponse({ installed: record }),
      });
      expect(state.status, kind).toBe('ready');
      if (state.status === 'ready') expect(state.action.kind, kind).toBe(kind);
    }
  });

  test('the enabled flag is carried through for the disabled-installed state', () => {
    const state = classifyStatusResponse({
      pageVersion: PAGE_VERSION,
      pageDigest: PAGE_DIGEST,
      response: okResponse({ installed: installed({ enabled: false }) }),
    });
    expect(state.status).toBe('ready');
    if (state.status === 'ready') {
      expect(state.action).toEqual({
        kind: 'installed',
        installedVersion: PAGE_VERSION,
        enabled: false,
      });
    }
  });

  test('downloadPermission is preserved so the UI can warn about Settings', () => {
    const state = classifyStatusResponse({
      pageVersion: PAGE_VERSION,
      pageDigest: PAGE_DIGEST,
      response: okResponse({ installed: null, downloadPermission: false }),
    });
    expect(state.status).toBe('ready');
    if (state.status === 'ready') expect(state.downloadPermission).toBe(false);
  });

  test('a structured refusal is a probe error, never an installation state', () => {
    for (const code of ['INVALID_ARGUMENT', 'ADAPTER_OFFER_REJECTED', 'INTERNAL_ERROR']) {
      expect(
        classifyStatusResponse({
          pageVersion: PAGE_VERSION,
          pageDigest: PAGE_DIGEST,
          response: { ok: false, code },
        }),
        code,
      ).toEqual({ status: 'probe-error' });
    }
  });

  test('an unknown failure code is rejected by the closed schema', () => {
    expect(
      classifyStatusResponse({
        pageVersion: PAGE_VERSION,
        pageDigest: PAGE_DIGEST,
        response: { ok: false, code: 'NOT_A_REAL_CODE' },
      }),
    ).toEqual({ status: 'probe-error' });
  });

  test('malformed or unexpected shapes are probe errors', () => {
    const malformed: unknown[] = [
      undefined,
      null,
      'ok',
      42,
      {},
      { ok: true },
      { ok: 'yes', extensionVersion: '0.8.0', downloadPermission: true, installed: null },
      { ok: true, extensionVersion: '', downloadPermission: true, installed: null },
      { ok: true, extensionVersion: '0.8.0', downloadPermission: true, installed: {} },
      {
        ok: true,
        extensionVersion: '0.8.0',
        downloadPermission: true,
        installed: { version: '1.0.0', packageDigest: 'A'.repeat(64), enabled: true },
      },
      // Strict: an extra field is a contract violation, not something to ignore.
      {
        ok: true,
        extensionVersion: '0.8.0',
        downloadPermission: true,
        installed: null,
        extensionState: 'ready',
      },
    ];

    for (const response of malformed) {
      expect(
        classifyStatusResponse({ pageVersion: PAGE_VERSION, pageDigest: PAGE_DIGEST, response }),
        JSON.stringify(response),
      ).toEqual({ status: 'probe-error' });
    }
  });
});

describe('providersToProbeState', () => {
  test('zero answers means extension-missing', () => {
    expect(providersToProbeState([])).toEqual({ status: 'extension-missing' });
  });

  test('one answer keeps the W6 shape plus provider identity', () => {
    expect(providersToProbeState([provider('p1', 'AgentTabset')])).toEqual({
      status: 'ready',
      providerId: 'p1',
      clientName: 'AgentTabset',
      extensionVersion: '0.8.0',
      downloadPermission: true,
      action: { kind: 'install' },
    });
  });

  test('two answers expose the selector and select the first by default', () => {
    const state = providersToProbeState([
      provider('p1', 'AgentTabset'),
      provider('p2', 'My Fork', okResponse({ installed: installed() })),
    ]);
    expect(state).toEqual({
      status: 'multiple',
      providers: [
        {
          status: 'ready',
          providerId: 'p1',
          clientName: 'AgentTabset',
          extensionVersion: '0.8.0',
          downloadPermission: true,
          action: { kind: 'install' },
        },
        {
          status: 'ready',
          providerId: 'p2',
          clientName: 'My Fork',
          extensionVersion: '0.8.0',
          downloadPermission: true,
          action: { kind: 'installed', installedVersion: PAGE_VERSION, enabled: true },
        },
      ],
      selectedProviderId: 'p1',
    });
  });

  test('the preferred provider survives a refresh when it is still present', () => {
    const state = providersToProbeState(
      [provider('p1', 'AgentTabset'), provider('p2', 'My Fork')],
      'p2',
    );
    expect(state.status).toBe('multiple');
    if (state.status === 'multiple') expect(state.selectedProviderId).toBe('p2');
  });

  test('an unknown preferred provider falls back to the first', () => {
    const state = providersToProbeState(
      [provider('p1', 'AgentTabset'), provider('p2', 'My Fork')],
      'gone',
    );
    expect(state.status).toBe('multiple');
    if (state.status === 'multiple') expect(state.selectedProviderId).toBe('p1');
  });

  test('duplicate provider ids are collapsed defensively', () => {
    const state = providersToProbeState([
      provider('p1', 'AgentTabset'),
      provider('p1', 'AgentTabset (duplicate)'),
    ]);
    expect(state.status).toBe('ready');
    if (state.status === 'ready') expect(state.clientName).toBe('AgentTabset');
  });

  test('a probe-error client is still selectable alongside a healthy one', () => {
    const failing = provider('p2', 'Broken Fork', { ok: false, code: 'INTERNAL_ERROR' });
    const state = providersToProbeState([provider('p1', 'AgentTabset'), failing], 'p2');
    expect(state.status).toBe('multiple');
    if (state.status === 'multiple') {
      expect(state.providers[1]).toEqual({
        status: 'probe-error',
        providerId: 'p2',
        clientName: 'Broken Fork',
      });
      expect(state.selectedProviderId).toBe('p2');
    }
  });
});

describe('selectedProvider / selectProvider', () => {
  const single: ExtensionProbeState = providersToProbeState([provider('p1', 'AgentTabset')]);
  const multiple: ExtensionProbeState = providersToProbeState([
    provider('p1', 'AgentTabset'),
    provider('p2', 'My Fork'),
  ]);

  test('a single state is its own selected provider', () => {
    expect(selectedProvider(single)?.providerId).toBe('p1');
    expect(selectedProvider({ status: 'extension-missing' })).toBeUndefined();
    expect(selectedProvider({ status: 'checking' })).toBeUndefined();
  });

  test('switching selects another present provider', () => {
    const switched = selectProvider(multiple, 'p2');
    expect(switched.status).toBe('multiple');
    expect(selectedProvider(switched)?.providerId).toBe('p2');
    expect(selectedProvider(switched)?.clientName).toBe('My Fork');
  });

  test('an unknown id leaves the selector unchanged', () => {
    expect(selectProvider(multiple, 'gone')).toEqual(multiple);
    expect(selectProvider(single, 'p2')).toEqual(single);
  });
});

describe('probeExtensionStatus', () => {
  test('the shared contract fixes the probe budget at 3 seconds', () => {
    expect(STATUS_PROBE_TIMEOUT_MS).toBe(3000);
  });

  test('maps every discovered answer into a provider state', async () => {
    const seen: {
      timeoutMs?: number | undefined;
      collectWindowMs?: number | undefined;
    }[] = [];
    const state = await probeExtensionStatus({
      transport: {
        discoverStatus(_query, options) {
          seen.push(options ?? {});
          return Promise.resolve([
            {
              providerId: 'p1',
              clientName: 'AgentTabset',
              response: okResponse({ installed: null }),
            },
            {
              providerId: 'p2',
              clientName: 'My Fork',
              response: okResponse({ installed: installed() }),
            },
          ]);
        },
      },
      query: query(),
      pageVersion: PAGE_VERSION,
      pageDigest: PAGE_DIGEST,
      collectWindowMs: 0,
    });

    expect(seen).toEqual([{ collectWindowMs: 0 }]);
    expect(state.status).toBe('multiple');
    if (state.status === 'multiple') {
      expect(state.providers.map((item) => item.providerId)).toEqual(['p1', 'p2']);
      expect(state.selectedProviderId).toBe('p1');
    }
  });

  test('a preferred provider is passed through to the selection', async () => {
    const state = await probeExtensionStatus({
      transport: {
        discoverStatus: () =>
          Promise.resolve([
            {
              providerId: 'p1',
              clientName: 'AgentTabset',
              response: okResponse({ installed: null }),
            },
            {
              providerId: 'p2',
              clientName: 'My Fork',
              response: okResponse({ installed: null }),
            },
          ]),
      },
      query: query(),
      pageVersion: PAGE_VERSION,
      pageDigest: PAGE_DIGEST,
      selectedProviderId: 'p2',
    });
    expect(state.status).toBe('multiple');
    if (state.status === 'multiple') expect(state.selectedProviderId).toBe('p2');
  });

  test('zero answers means extension-missing', async () => {
    const state = await probeExtensionStatus({
      transport: { discoverStatus: () => Promise.resolve([]) },
      query: query(),
      pageVersion: PAGE_VERSION,
      pageDigest: PAGE_DIGEST,
    });
    expect(state).toEqual({ status: 'extension-missing' });
  });

  test('a transport rejection means extension-missing, not a failure claim', async () => {
    const state = await probeExtensionStatus({
      transport: { discoverStatus: () => Promise.reject(new Error('bridge unavailable')) },
      query: query(),
      pageVersion: PAGE_VERSION,
      pageDigest: PAGE_DIGEST,
    });
    expect(state).toEqual({ status: 'extension-missing' });
  });

  test('a malformed payload from one client becomes probe-error for that client', async () => {
    const state = await probeExtensionStatus({
      transport: {
        discoverStatus: () =>
          Promise.resolve([
            { providerId: 'p1', clientName: 'AgentTabset', response: { ok: true } },
          ]),
      },
      query: query(),
      pageVersion: PAGE_VERSION,
      pageDigest: PAGE_DIGEST,
    });
    expect(state).toEqual({
      status: 'probe-error',
      providerId: 'p1',
      clientName: 'AgentTabset',
    });
  });
});

describe('probeMessage', () => {
  test('extension-missing directs the reader to install the extension', () => {
    const text = probeMessage({ status: 'extension-missing' }, PAGE_VERSION);
    expect(text).toContain('安装');
    expect(text).not.toContain('已安装');
  });

  test('probe-error keeps the manual handoff and download fallback', () => {
    const text = probeMessage(
      { status: 'probe-error', providerId: 'p1', clientName: 'AgentTabset' },
      PAGE_VERSION,
    );
    expect(text).toContain('无法确认');
    expect(text).toContain('下载');
    expect(text).not.toContain('已安装');
  });

  test('install mentions review and the download permission when missing', () => {
    const text = probeMessage(
      {
        status: 'ready',
        providerId: 'p1',
        clientName: 'AgentTabset',
        extensionVersion: '0.8.0',
        downloadPermission: false,
        action: { kind: 'install' },
      },
      PAGE_VERSION,
    );
    expect(text).toContain('未安装');
    expect(text).toContain('审查');
    expect(text).toContain('Settings');
  });

  test('update names both versions', () => {
    const text = probeMessage(
      {
        status: 'ready',
        providerId: 'p1',
        clientName: 'AgentTabset',
        extensionVersion: '0.8.0',
        downloadPermission: true,
        action: { kind: 'update', installedVersion: '0.9.0' },
      },
      '1.0.0',
    );
    expect(text).toContain('v0.9.0');
    expect(text).toContain('v1.0.0');
  });

  test('downgrade states that a higher version is installed', () => {
    const text = probeMessage(
      {
        status: 'ready',
        providerId: 'p1',
        clientName: 'AgentTabset',
        extensionVersion: '0.8.0',
        downloadPermission: true,
        action: { kind: 'downgrade', installedVersion: '2.0.0' },
      },
      '1.0.0',
    );
    expect(text).toContain('更高版本');
    expect(text).toContain('v2.0.0');
  });

  test('reinstall explains the digest difference', () => {
    const text = probeMessage(
      {
        status: 'ready',
        providerId: 'p1',
        clientName: 'AgentTabset',
        extensionVersion: '0.8.0',
        downloadPermission: true,
        action: { kind: 'reinstall', installedVersion: '1.0.0' },
      },
      '1.0.0',
    );
    expect(text).toContain('摘要');
  });

  test('installed reports the version, and disabled points at Settings', () => {
    const enabled = probeMessage(
      {
        status: 'ready',
        providerId: 'p1',
        clientName: 'AgentTabset',
        extensionVersion: '0.8.0',
        downloadPermission: true,
        action: { kind: 'installed', installedVersion: '1.0.0', enabled: true },
      },
      '1.0.0',
    );
    expect(enabled).toContain('已安装 v1.0.0');
    expect(enabled).not.toContain('已停用');

    const disabled = probeMessage(
      {
        status: 'ready',
        providerId: 'p1',
        clientName: 'AgentTabset',
        extensionVersion: '0.8.0',
        downloadPermission: true,
        action: { kind: 'installed', installedVersion: '1.0.0', enabled: false },
      },
      '1.0.0',
    );
    expect(disabled).toContain('已停用');
    expect(disabled).toContain('Settings');
  });

  test('multiple prefixes the selected client name and follows the selection', () => {
    const state = providersToProbeState([
      provider('p1', 'AgentTabset'),
      provider('p2', 'My Fork', okResponse({ installed: installed() })),
    ]);
    expect(probeMessage(state, PAGE_VERSION)).toContain('AgentTabset：');
    const switched = selectProvider(state, 'p2');
    expect(probeMessage(switched, PAGE_VERSION)).toContain('My Fork：');
    expect(probeMessage(switched, PAGE_VERSION)).toContain('已安装 v1.0.0');
  });

  test('skipped reuses the unavailable guidance', () => {
    expect(probeMessage({ status: 'skipped', reason: 'download-only' }, PAGE_VERSION)).toContain(
      'download-only',
    );
  });
});
