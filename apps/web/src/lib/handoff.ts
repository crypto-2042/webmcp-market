import { t } from './i18n.ts';
import {
  ADAPTER_OFFER_PAGE_TIMEOUT_MS,
  AdapterOfferFailureCodeSchema,
  AdapterOfferResponseSchema,
  safeParse,
} from './contracts.ts';

/**
 * The handoff state machine.
 *
 * Pure functions with no DOM and no React, so every transition — including the ones that
 * are hard to reach in a browser, like a late callback arriving after a timeout — is
 * covered by a direct unit test.
 *
 * The contract's guarantees are enforced here rather than trusted to a caller:
 *
 * - Only a user click starts a send, and only a click leaves a terminal state.
 * - A response is attributed to one request by sequence number. Anything addressing a
 *   previous request is ignored, so a late reply cannot resurrect an abandoned attempt.
 * - An unparseable, unknown-code or wrong-shaped response becomes `unconfirmed`, never
 *   `failed` and never `staged`. A page must not infer installation state it cannot know.
 */

/**
 * Why a handoff action is unavailable.
 *
 * Distinguished rather than collapsed into one "disabled" flag: each has different copy,
 * and the reader needs to know whether it is their extension, the site's configuration, or
 * the build that is the reason.
 */
export type UnavailableReason =
  'download-only' | 'stub-contract' | 'origin-mismatch' | 'no-extension-api';

export type HandoffState =
  | { readonly status: 'idle' }
  | { readonly status: 'unavailable'; readonly reason: UnavailableReason }
  | { readonly status: 'sending'; readonly requestId: number }
  | { readonly status: 'staged'; readonly requestId: number; readonly packageName: string }
  | {
      readonly status: 'failed';
      readonly requestId: number;
      readonly code: string;
    }
  | { readonly status: 'unconfirmed'; readonly requestId: number };

export type HandoffEvent =
  | { readonly type: 'click'; readonly nextRequestId: number }
  | { readonly type: 'response'; readonly requestId: number; readonly response: unknown }
  | { readonly type: 'timeout'; readonly requestId: number }
  | { readonly type: 'channel-error'; readonly requestId: number };

/** How a parsed response maps onto a terminal state. */
type Classification =
  | { readonly kind: 'staged'; readonly packageName: string }
  | { readonly kind: 'failed'; readonly code: string }
  | { readonly kind: 'unconfirmed' };

/**
 * Classifies a response envelope.
 *
 * The schema is the closed contract, so an unexpected field, an unknown failure code or a
 * non-object all fail the same way: unconfirmed. That is deliberate — the page cannot tell
 * "the extension refused" from "something else answered", and guessing would be worse than
 * admitting uncertainty.
 */
export function classifyResponse(response: unknown): Classification {
  const parsed = safeParse(AdapterOfferResponseSchema, response);
  if (!parsed.success) return { kind: 'unconfirmed' };

  if (parsed.output.ok) return { kind: 'staged', packageName: parsed.output.name };

  // Defensive second check. The response schema already restricts `code` to the closed
  // set, so this only fires if that ever stops being true; treating an unrecognized code
  // as unconfirmed keeps the page from acting on a code it does not understand.
  const known = safeParse(AdapterOfferFailureCodeSchema, parsed.output.code);
  if (!known.success) return { kind: 'unconfirmed' };

  return { kind: 'failed', code: known.output };
}

/** Whether a state accepts a click. */
export function canSend(state: HandoffState): boolean {
  return (
    state.status === 'idle' ||
    state.status === 'staged' ||
    state.status === 'failed' ||
    state.status === 'unconfirmed'
  );
}

export function reduce(state: HandoffState, event: HandoffEvent): HandoffState {
  switch (event.type) {
    case 'click': {
      // One send at a time: a click while a request is in flight is ignored rather than
      // queued, because the extension accepts only one download per source anyway.
      if (state.status === 'sending' || state.status === 'unavailable') return state;
      return { status: 'sending', requestId: event.nextRequestId };
    }

    case 'response': {
      // A reply that does not belong to the in-flight request is discarded. This is what
      // makes a late callback harmless after a timeout already moved the state on.
      if (state.status !== 'sending' || state.requestId !== event.requestId) return state;
      const classification = classifyResponse(event.response);
      if (classification.kind === 'staged') {
        return {
          status: 'staged',
          requestId: event.requestId,
          packageName: classification.packageName,
        };
      }
      if (classification.kind === 'failed') {
        return { status: 'failed', requestId: event.requestId, code: classification.code };
      }
      return { status: 'unconfirmed', requestId: event.requestId };
    }

    case 'timeout': {
      if (state.status !== 'sending' || state.requestId !== event.requestId) return state;
      // The extension may still have staged the package: its own budget is shorter than
      // the page's, so a page timeout means the outcome is unknown, not that it failed.
      return { status: 'unconfirmed', requestId: event.requestId };
    }

    case 'channel-error': {
      if (state.status !== 'sending' || state.requestId !== event.requestId) return state;
      // The message may never have been delivered, or the reply may have been lost.
      return { status: 'unconfirmed', requestId: event.requestId };
    }

    /* c8 ignore next 2 -- exhaustive over the event union */
    default:
      return state;
  }
}

/** The wait budget, taken from the shared contract so it cannot drift from the extension. */
export const PAGE_TIMEOUT_MS = ADAPTER_OFFER_PAGE_TIMEOUT_MS;

/**
 * What the reader should be told, given a state.
 *
 * Text lives here rather than in the component so a unit test can assert that every
 * failure code produces guidance, and that no message claims an installation happened.
 */
export function messageFor(state: HandoffState): string {
  switch (state.status) {
    case 'idle':
      return t(
        '移交会把包交给扩展下载并暂存，仍需你在面板中人工审查后才会安装。',
        'Handoff lets the extension download and stage the package. Review it in the panel before installing.',
      );
    case 'sending':
      return t(
        '正在把包交给扩展下载并校验。请勿重复点击。',
        'The extension is downloading and verifying the package. Please wait.',
      );
    case 'staged':
      // Staging is not installing. The extension opens its Settings review page itself;
      // the page only reports what it was told and asks the reader to confirm there.
      return `${t('已在 AgentTabset 设置页打开「', 'AgentTabset Settings opened a review for “')}${state.packageName}${t('」的审查，请确认安装/更新。', '”. Confirm the installation or update there.')}`;
    case 'failed':
      return `${FAILURE_GUIDANCE[state.code] ?? UNKNOWN_GUIDANCE}`;
    case 'unconfirmed':
      return UNKNOWN_GUIDANCE;
    case 'unavailable':
      return UNAVAILABLE_GUIDANCE[state.reason];
    /* c8 ignore next 2 -- exhaustive over the state union */
    default:
      return '';
  }
}

/**
 * Guidance per failure code, matching the closed set in the extension contract.
 *
 * Each message says what the reader can do next and avoids quoting internal errors: the
 * page is not shown stacks, response bodies or permission details, because the error code
 * set is deliberately not a channel for probing extension state.
 */
export const FAILURE_GUIDANCE: Record<string, string> = {
  INVALID_ARGUMENT: t(
    '包格式或体积不合格。请下载 JSON 留档，或联系作者确认包是否完整。',
    'Invalid package format or size. Save the JSON or contact the author to check its integrity.',
  ),
  ADAPTER_OFFER_REJECTED: t(
    '移交失败：来源不被允许或下载未成功。请按故障排查指引检查后手动重试。',
    'The origin was rejected or the download failed. Check the troubleshooting guide before retrying.',
  ),
  HOST_PERMISSION_REQUIRED: t(
    '扩展缺少本站的下载权限。请到 AgentTabset Settings 授予后再试。',
    'Grant download access for this site in AgentTabset Settings and try again.',
  ),
  ADAPTER_OFFER_BUSY: t(
    '已有下载或待审查项。请先到侧栏处理当前审查，不要重复发起。',
    'Another download or review is pending. Finish it in the sidebar first.',
  ),
  ADAPTER_OFFER_RATE_LIMITED: t(
    '距离上次下载不足 10 秒。请等待至少 10 秒后再次点击。',
    'Wait at least 10 seconds between download attempts.',
  ),
  REQUEST_TIMEOUT: t(
    '下载超出时间预算，结果不确定。请先查看面板是否已有待审查项，再决定是否重试。',
    'Download timed out. Check the panel for a pending review before retrying.',
  ),
  ADAPTER_INTEGRITY_FAILED: t(
    '内容校验失败，摘要与包不符。请联系维护者，不要使用该包。',
    'Digest mismatch. Do not use this package. Contact the maintainer.',
  ),
  INTERNAL_ERROR: t(
    '扩展内部失败，结果未确认。请查看面板，不要据此判断未安装。',
    'Internal extension error. Check the panel. Installation status is unknown.',
  ),
};

/**
 * The one message used whenever the outcome is unknown.
 *
 * Never "not installed" and never "failed": after a timeout or a malformed response the
 * page genuinely does not know, and the extension may already be holding the package.
 */
export const UNKNOWN_GUIDANCE = t(
  '未确认送达：包可能已经暂存。请先查看 AgentTabset 面板，再决定是否重试。不要据此判断未安装。',
  'Delivery unconfirmed. The package may already be staged. Check the AgentTabset panel before retrying. Installation status is unknown.',
);

export const UNAVAILABLE_GUIDANCE: Record<UnavailableReason, string> = {
  'download-only': t(
    '本站当前为 download-only 构建，不提供移交。下载 JSON 可留档或供开发者使用。',
    'This download-only build does not support handoff. Download the JSON for reference or development.',
  ),
  'stub-contract': t(
    '移交未接入：契约仍是占位实现。下载 JSON 可留档或供开发者使用。',
    'Handoff is unavailable with this placeholder contract. Download the JSON for reference or development.',
  ),
  'origin-mismatch': t(
    '当前页面来源与本站编译的正式来源不一致，因此不提供移交；镜像与预览环境只能下载。',
    'This origin differs from the configured market origin. Mirrors and previews only support downloads.',
  ),
  // Phrased as an action for the reader, not as a statement about their browser: the page
  // cannot observe whether an extension is installed, and must not appear to. The detail
  // page's status probe reports the missing channel as `extension-missing` instead of
  // using this reason, so this copy is only the defensive fallback.
  'no-extension-api': t(
    '此浏览器没有可用的扩展消息通道。若本应可用，请检查扩展是否启用；也可以下载 JSON 留档。',
    'Extension messaging is unavailable. Check that the extension is enabled or download the JSON.',
  ),
};
