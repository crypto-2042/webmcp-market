import { t } from './i18n.ts';
import {
  ADAPTER_STATUS_TIMEOUT_MS,
  AdapterStatusResponseSchema,
  compareAdapterVersions,
  safeParse,
  type AdapterStatusQuery,
  type InstalledAdapterStatus,
} from './contracts.ts';
import { UNAVAILABLE_GUIDANCE, type UnavailableReason } from './handoff.ts';

/**
 * The Adapter detail page's read-only status probe.
 *
 * Pure functions with no DOM and no React, so every branch — including a timeout, an
 * unanswered discovery, a malformed response and several installed clients — is covered
 * by a direct unit test.
 *
 * Three rules shape this module:
 *
 * 1. Only the reviewed upstream schema decides whether a response is interpretable. A
 *    field the contract does not allow, an unknown failure code, or a wrong shape becomes
 *    `probe-error`; it never becomes an installation claim.
 * 2. Zero answers, an unreachable bridge and the discovery timeout all mean the same
 *    thing to the reader: the page cannot know the local state, so it offers the install
 *    path instead of asserting "not installed".
 * 3. Several compatible clients may be installed (the official extension and a fork, for
 *    example). Each is kept separately with its `providerId`; the UI selects one and the
 *    offer is sent only to that provider.
 */

export type AdapterAction =
  | { readonly kind: 'install' }
  | { readonly kind: 'update'; readonly installedVersion: string }
  | { readonly kind: 'downgrade'; readonly installedVersion: string }
  | { readonly kind: 'reinstall'; readonly installedVersion: string }
  | {
      readonly kind: 'installed';
      readonly installedVersion: string;
      readonly enabled: boolean;
    };

/** One client's interpreted status, before the provider identity is attached. */
export type ClassifiedStatus =
  | {
      readonly status: 'ready';
      readonly extensionVersion: string;
      readonly downloadPermission: boolean;
      readonly action: AdapterAction;
    }
  | { readonly status: 'probe-error' };

/** One discovered client and its interpreted status. */
export interface ProviderProbe {
  readonly providerId: string;
  readonly clientName: string;
  readonly state: ClassifiedStatus;
}

/** A client flattened for rendering, with its provider identity retained. */
export type SingleProviderProbe =
  | {
      readonly status: 'ready';
      readonly providerId: string;
      readonly clientName: string;
      readonly extensionVersion: string;
      readonly downloadPermission: boolean;
      readonly action: AdapterAction;
    }
  | {
      readonly status: 'probe-error';
      readonly providerId: string;
      readonly clientName: string;
    };

/**
 * The probe state.
 *
 * `skipped` is produced by the caller when handoff is unavailable for a build-level
 * reason. `checking` exists so the UI can keep the static message while a query is in
 * flight, without inventing an outcome. `multiple` carries the selector state: a
 * `selectedProviderId` always names one of `providers`.
 */
export type ExtensionProbeState =
  | { readonly status: 'skipped'; readonly reason: UnavailableReason }
  | { readonly status: 'checking' }
  | { readonly status: 'extension-missing' }
  | SingleProviderProbe
  | {
      readonly status: 'multiple';
      readonly providers: readonly SingleProviderProbe[];
      readonly selectedProviderId: string;
    };

/** The wait budget, taken from the shared contract so it cannot drift. */
export const STATUS_PROBE_TIMEOUT_MS = ADAPTER_STATUS_TIMEOUT_MS;

/**
 * Chooses what the detail page should offer for one verified page version and one
 * installed record.
 *
 * The comparison is delegated to the upstream `compareAdapterVersions`; a lexicographic
 * comparison would put `1.10.0` below `1.9.0` and offer a downgrade as an update.
 */
export function deriveAdapterAction(input: {
  readonly pageVersion: string;
  readonly pageDigest: string;
  readonly installed: InstalledAdapterStatus | null;
}): AdapterAction {
  const { installed } = input;
  if (installed === null) return { kind: 'install' };

  const comparison = compareAdapterVersions(input.pageVersion, installed.version);
  if (comparison > 0) {
    return { kind: 'update', installedVersion: installed.version };
  }
  if (comparison < 0) {
    return { kind: 'downgrade', installedVersion: installed.version };
  }
  // Same version. A different digest means the local copy is not the reviewed package —
  // reinstall, not "already installed".
  if (installed.packageDigest !== input.pageDigest) {
    return { kind: 'reinstall', installedVersion: installed.version };
  }
  return { kind: 'installed', installedVersion: installed.version, enabled: installed.enabled };
}

/**
 * Classifies a raw status payload.
 *
 * A resolved `{ok: false}` is a protocol refusal, not a state: the failure codes are
 * deliberately not a channel for reading extension state, so the page must not translate
 * one into "not installed". Both a refusal and a malformed response are `probe-error`,
 * which keeps the manual handoff and the download link available.
 */
export function classifyStatusResponse(input: {
  readonly pageVersion: string;
  readonly pageDigest: string;
  readonly response: unknown;
}): ClassifiedStatus {
  const parsed = safeParse(AdapterStatusResponseSchema, input.response);
  if (!parsed.success || !parsed.output.ok) return { status: 'probe-error' };

  return {
    status: 'ready',
    extensionVersion: parsed.output.extensionVersion,
    downloadPermission: parsed.output.downloadPermission,
    action: deriveAdapterAction({
      pageVersion: input.pageVersion,
      pageDigest: input.pageDigest,
      installed: parsed.output.installed,
    }),
  };
}

function toSingle(provider: ProviderProbe): SingleProviderProbe {
  if (provider.state.status === 'ready') {
    return {
      status: 'ready',
      providerId: provider.providerId,
      clientName: provider.clientName,
      extensionVersion: provider.state.extensionVersion,
      downloadPermission: provider.state.downloadPermission,
      action: provider.state.action,
    };
  }
  return {
    status: 'probe-error',
    providerId: provider.providerId,
    clientName: provider.clientName,
  };
}

/**
 * Maps discovered clients onto the UI state.
 *
 * Duplicate `providerId`s are collapsed defensively (the transport already dedupes). A
 * single provider keeps the W6 shape with its identity added; two or more expose the
 * selector and preserve `preferredProviderId` when it still names a live client.
 */
export function providersToProbeState(
  providers: readonly ProviderProbe[],
  preferredProviderId?: string,
): ExtensionProbeState {
  const unique = new Map<string, ProviderProbe>();
  for (const provider of providers) {
    if (!unique.has(provider.providerId)) unique.set(provider.providerId, provider);
  }
  const list = [...unique.values()].map(toSingle);

  if (list.length === 0) return { status: 'extension-missing' };
  const first = list[0];
  if (first === undefined) return { status: 'extension-missing' };
  if (list.length === 1) return first;

  const selected = list.some((item) => item.providerId === preferredProviderId)
    ? (preferredProviderId ?? first.providerId)
    : first.providerId;
  return { status: 'multiple', providers: list, selectedProviderId: selected };
}

/** The provider whose CTA and message are currently shown. */
export function selectedProvider(state: ExtensionProbeState): SingleProviderProbe | undefined {
  if (state.status === 'ready' || state.status === 'probe-error') return state;
  if (state.status !== 'multiple') return undefined;
  return (
    state.providers.find((item) => item.providerId === state.selectedProviderId) ??
    state.providers[0]
  );
}

/** Switches the selector. Unknown ids leave the state unchanged. */
export function selectProvider(
  state: ExtensionProbeState,
  providerId: string,
): ExtensionProbeState {
  if (state.status !== 'multiple') return state;
  if (!state.providers.some((item) => item.providerId === providerId)) return state;
  return { ...state, selectedProviderId: providerId };
}

/** The part of the transport discovery needs; narrower than `HandoffTransport`. */
export interface StatusDiscoveryTransport {
  discoverStatus(
    query: AdapterStatusQuery,
    options?: {
      readonly timeoutMs?: number | undefined;
      readonly collectWindowMs?: number | undefined;
    },
  ): Promise<
    readonly {
      readonly providerId: string;
      readonly clientName: string;
      readonly response: unknown;
    }[]
  >;
}

/**
 * Runs one discovery and interprets every answer.
 *
 * The transport owns the timeout and collection window, so this stays a pure mapping.
 * A transport failure is treated the same as no answer: the page cannot know, and the
 * useful next step is installing/enabling a compatible client.
 */
export async function probeExtensionStatus(input: {
  readonly transport: StatusDiscoveryTransport;
  readonly query: AdapterStatusQuery;
  readonly pageVersion: string;
  readonly pageDigest: string;
  readonly timeoutMs?: number | undefined;
  readonly collectWindowMs?: number | undefined;
  readonly selectedProviderId?: string | undefined;
}): Promise<ExtensionProbeState> {
  try {
    const discovered = await input.transport.discoverStatus(input.query, {
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      ...(input.collectWindowMs === undefined ? {} : { collectWindowMs: input.collectWindowMs }),
    });
    const providers: ProviderProbe[] = discovered.map((item) => ({
      providerId: item.providerId,
      clientName: item.clientName,
      state: classifyStatusResponse({
        pageVersion: input.pageVersion,
        pageDigest: input.pageDigest,
        response: item.response,
      }),
    }));
    return providersToProbeState(providers, input.selectedProviderId);
  } catch {
    return { status: 'extension-missing' };
  }
}

function messageForSingle(state: SingleProviderProbe, pageVersion: string): string {
  if (state.status === 'probe-error') {
    return t(
      '无法确认本地安装状态（扩展拒绝或响应异常）。你仍可手动尝试移交，或下载 JSON 留档。',
      'Unable to confirm installation. The extension declined or returned an invalid response. Try handoff manually or download the JSON.',
    );
  }
  const permission = state.downloadPermission
    ? ''
    : t(
        ' 需先在 AgentTabset Settings 中授予本站下载权限。',
        ' Grant this site download access in AgentTabset Settings first.',
      );
  switch (state.action.kind) {
    case 'install':
      return `${t('未安装该 Adapter。安装前仍需你在扩展中人工审查。', 'This adapter is not installed. Review it in the extension before installation.')}${permission}`;
    case 'update':
      return `${t('已安装 v', 'Installed v')}${state.action.installedVersion}${t('，可更新到 v', '. Update available: v')}${pageVersion}${t('。', '.')}${permission}`;
    case 'downgrade':
      return (
        `${t('已安装更高版本 v', 'A newer version is installed: v')}${state.action.installedVersion}${t('。', '.')}` +
        `${t('切换至 v', 'Switch to v')}${pageVersion} ${t('属于降级，需要你显式点击并由扩展审查。', ' is a downgrade. Click to request it and review it in the extension.')}${permission}`
      );
    case 'reinstall':
      return (
        `${t('已安装 v', 'Installed v')}${state.action.installedVersion}${t('，但本地包摘要与市场包不同。', '. The local digest differs from the market package. ')}` +
        `${t('重新安装 v', 'Reinstall v')}${pageVersion} ${t('会替换本地内容。', ' will replace the local copy.')}${permission}`
      );
    case 'installed':
      return state.action.enabled
        ? `${t('已安装 v', 'Installed v')}${state.action.installedVersion}${t('。无需重复安装。', '. No need to reinstall.')}`
        : `${t('已安装 v', 'Installed v')}${state.action.installedVersion}${t('（已停用）。请在 AgentTabset Settings 中启用后再使用。', ' (disabled). Enable it in AgentTabset Settings before use.')}`;
    /* c8 ignore next 2 -- exhaustive over the action union */
    default:
      return '';
  }
}

/**
 * What the reader should be told, given a probe state.
 *
 * Every message is written so it cannot be mistaken for the extension's own conclusion
 * unless it is one: `ready/installed` is the only state allowed to say "已安装", and it
 * comes from the reviewed response schema. With several clients the selected client's
 * name prefixes the message so the reader knows which one the CTA refers to.
 */
export function probeMessage(state: ExtensionProbeState, pageVersion: string): string {
  switch (state.status) {
    case 'skipped':
      return UNAVAILABLE_GUIDANCE[state.reason];
    case 'checking':
      return t(
        '正在检测 AgentTabset 扩展与本地版本…',
        'Checking AgentTabset and the installed version…',
      );
    case 'extension-missing':
      return t(
        '未检测到 AgentTabset 扩展。请先安装插件；安装后回到本页会自动重新检测，必要时刷新页面。',
        'No AgentTabset extension detected. Install it and return to this page to check again. Refresh if needed.',
      );
    case 'probe-error':
    case 'ready':
      return messageForSingle(state, pageVersion);
    case 'multiple': {
      const selected = selectedProvider(state);
      if (selected === undefined) return '';
      return `${selected.clientName}：${messageForSingle(selected, pageVersion)}`;
    }
    /* c8 ignore next 2 -- exhaustive over the state union */
    default:
      return '';
  }
}
