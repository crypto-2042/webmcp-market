import { t } from '../lib/i18n.ts';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { HANDOFF_IS_STUB, readBootstrap } from '../lib/contracts.ts';
import {
  PAGE_TIMEOUT_MS,
  canSend,
  messageFor,
  reduce,
  type HandoffState,
  type UnavailableReason,
} from '../lib/handoff.ts';
import {
  probeExtensionStatus,
  probeMessage,
  selectProvider,
  selectedProvider,
  type ExtensionProbeState,
} from '../lib/detail-status.ts';
import {
  buildOffer,
  buildStatusQuery,
  getPostMessageTransport,
  type HandoffTransport,
} from '../lib/transport.ts';

/**
 * The handoff action and, on an Adapter detail page, the open-bridge status probe.
 *
 * There is no extension id anywhere: the page posts a same-origin envelope on
 * `webmcp-marketplace-v1` and every compatible client answers for itself. With one
 * client the UI is identical to the previous single-extension version; with several the
 * reader picks one and the offer is addressed only to that provider.
 *
 * With JavaScript disabled the generator's disabled button does nothing, which is why the
 * download link is always rendered beside it and never depends on this component. The
 * adapter identity comes from the build-time `data-props`, never from the URL.
 */

interface Props {
  /** Absolute path of the verified package, generated from its digest. */
  readonly packagePath?: string;
  readonly packageName?: string;
  /** The adapter whose detail/version page this is, injected at build time. */
  readonly adapterId?: string;
  /** The exact version this page documents, injected at build time. */
  readonly packageVersion?: string;
  /** The verified package digest for that version, injected at build time. */
  readonly packageDigest?: string;
  /** Injected by tests. Production uses the same-origin postMessage transport. */
  readonly transport?: HandoffTransport | undefined;
}

/** At most one automatic re-probe per second, so focus/visibility/ready churn cannot spam. */
const PROBE_REFRESH_MIN_MS = 1_000;

function sameOrigin(siteOrigin: string): boolean {
  try {
    return window.location.origin === new URL(siteOrigin).origin;
  } catch {
    return false;
  }
}

/**
 * Decides whether handoff can be offered at all.
 *
 * Returns only build-level reasons. A missing bridge client is deliberately not one: it
 * is what discovery reports (`extension-missing`), so the reader gets the
 * install-the-extension path rather than a disabled button.
 */
function unavailableReason(
  bootstrap: ReturnType<typeof readBootstrap>,
): UnavailableReason | undefined {
  // Order matters for the message the reader sees. The most specific true reason is
  // reported: an origin mismatch is a different situation from a download-only build, and
  // saying "download-only" while the page is in handoff mode would be simply wrong.
  if (bootstrap.mode !== 'handoff') return 'download-only';
  if (HANDOFF_IS_STUB) return 'stub-contract';

  // The compiled origin must match the origin actually being served. A mirror or a preview
  // deployment is a different origin, and the open bridge is only injected on the
  // configured marketplace origin.
  if (bootstrap.siteOrigin === null) return 'origin-mismatch';
  if (!sameOrigin(bootstrap.siteOrigin)) return 'origin-mismatch';

  return undefined;
}

export default function HandoffButton({
  packagePath = '',
  packageName = '',
  adapterId,
  packageVersion = '',
  packageDigest = '',
  transport,
}: Props) {
  // Read once per mount: the bootstrap is build output and cannot change while the page
  // is open.
  const [bootstrap] = useState(() => readBootstrap());
  const [initialReason] = useState<UnavailableReason | undefined>(() =>
    unavailableReason(bootstrap),
  );
  const [state, setState] = useState<HandoffState>(() =>
    initialReason === undefined
      ? { status: 'idle' }
      : { status: 'unavailable', reason: initialReason },
  );
  const [probe, setProbe] = useState<ExtensionProbeState | undefined>(() =>
    initialReason === undefined ? undefined : { status: 'skipped', reason: initialReason },
  );

  const nextRequestId = useRef(1);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const active = transport ?? getPostMessageTransport();

  const mounted = useRef(true);
  const probing = useRef(false);
  const lastProbeAt = useRef(0);
  // The selected provider survives refreshes as long as that client is still present.
  const preferredProviderId = useRef<string | undefined>(undefined);

  const probeEligible =
    initialReason === undefined &&
    adapterId !== undefined &&
    adapterId !== '' &&
    packageVersion !== '' &&
    packageDigest !== '';

  // A pending timer outliving the component would call setState on an unmounted tree and,
  // worse, could report a timeout for a request nobody is waiting on any more.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== undefined) clearTimeout(timer.current);
    };
  }, []);

  const runProbe = useCallback(
    (options?: { readonly force?: boolean }): void => {
      if (!probeEligible || probing.current) return;
      const now = Date.now();
      if (options?.force !== true && now - lastProbeAt.current < PROBE_REFRESH_MIN_MS) return;

      const query = adapterId === undefined ? undefined : buildStatusQuery(adapterId);
      if (query === undefined || packageVersion === '' || packageDigest === '') return;

      lastProbeAt.current = now;
      probing.current = true;
      setProbe({ status: 'checking' });
      void probeExtensionStatus({
        transport: active,
        query,
        pageVersion: packageVersion,
        pageDigest: packageDigest,
        selectedProviderId: preferredProviderId.current,
      })
        .then((next) => {
          probing.current = false;
          if (!mounted.current) return;
          setProbe(next);

          // Keep the selector stable across refreshes, and remember which client the
          // status/CTA now refers to.
          const chosen = selectedProvider(next);
          if (chosen !== undefined) preferredProviderId.current = chosen.providerId;
          if (next.status === 'multiple') preferredProviderId.current = next.selectedProviderId;

          // A confirmed install supersedes the earlier "staged for review" outcome. The
          // status query is the authority here: once the selected client reports the
          // exact page version and digest, the reader should see "已安装" instead of the
          // stale staging copy.
          if (chosen?.status === 'ready' && chosen.action.kind === 'installed') {
            setState((current) => (current.status === 'staged' ? { status: 'idle' } : current));
          }
        })
        .catch(() => {
          // `probeExtensionStatus` already maps transport failures to an empty result;
          // this is the defensive path for an unexpected throw. A page that cannot know
          // the local state offers the install path rather than a failure claim.
          probing.current = false;
          if (mounted.current) setProbe({ status: 'extension-missing' });
        });
    },
    [probeEligible, adapterId, packageVersion, packageDigest, active],
  );

  // One automatic discovery on mount. It is a read-only query and never consumes the
  // offer rate limit. Deferring it also keeps the first paint identical to the generated
  // markup before any async state appears.
  useEffect(() => {
    const handle = setTimeout(() => runProbe({ force: true }), 0);
    return () => clearTimeout(handle);
  }, [runProbe]);

  // Returning from the extension's Settings review is the moment local state may have
  // changed. Re-probe when the page becomes visible or the window regains focus, with a
  // throttle so focus churn cannot produce a query per event.
  useEffect(() => {
    if (!probeEligible) return;
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') runProbe();
    };
    const onFocus = (): void => runProbe();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, [probeEligible, runProbe]);

  // A client injected after hydration (or re-enabled) announces `ready`. Re-discover so
  // the page does not stay on "install the extension" until the next focus event.
  useEffect(() => {
    if (!probeEligible) return;
    return active.onReady?.(() => runProbe());
  }, [probeEligible, active, runProbe]);

  const chosen = probe === undefined ? undefined : selectedProvider(probe);

  const onSelectProvider = useCallback((providerId: string): void => {
    preferredProviderId.current = providerId;
    setProbe((current) => (current === undefined ? current : selectProvider(current, providerId)));
  }, []);

  const onClick = useCallback(() => {
    // Only a click starts a send, and only when the selected provider says an offer makes
    // sense. A manual retry after `probe-error` is allowed; extension-missing and
    // installed states do not render this handler at all.
    const offerAllowed =
      probe === undefined ||
      (chosen !== undefined &&
        (chosen.status === 'probe-error' ||
          (chosen.status === 'ready' && chosen.action.kind !== 'installed')));
    if (!offerAllowed || !canSend(state) || state.status === 'unavailable') return;

    const requestId = nextRequestId.current;
    nextRequestId.current += 1;
    setState((current) => reduce(current, { type: 'click', nextRequestId: requestId }));

    // The page waits longer than the extension's own budget, so a page timeout means the
    // extension already gave up rather than the page guessing from its own clock.
    timer.current = setTimeout(() => {
      setState((current) => reduce(current, { type: 'timeout', requestId }));
    }, PAGE_TIMEOUT_MS);

    const settle = (event: { type: 'response'; response: unknown } | { type: 'channel-error' }) => {
      if (timer.current !== undefined) clearTimeout(timer.current);
      setState((current) =>
        event.type === 'response'
          ? reduce(current, { type: 'response', requestId, response: event.response })
          : reduce(current, { type: 'channel-error', requestId }),
      );
    };

    const target = chosen?.providerId;
    void active
      .send(
        buildOffer({ url: `${window.location.origin}${packagePath}`, name: packageName }),
        target === undefined ? undefined : { providerId: target },
      )
      .then((response: unknown) => {
        settle({ type: 'response', response });
      })
      .catch(() => {
        settle({ type: 'channel-error' });
      });
  }, [probe, chosen, state, active, packagePath, packageName]);

  const offerDisabled =
    !canSend(state) ||
    state.status === 'unavailable' ||
    !(
      probe === undefined ||
      (chosen !== undefined &&
        (chosen.status === 'probe-error' ||
          (chosen.status === 'ready' && chosen.action.kind !== 'installed')))
    );

  /** The primary action for the current selection. */
  function primaryAction(): ReactNode {
    if (
      state.status === 'unavailable' ||
      probe === undefined ||
      probe.status === 'checking' ||
      probe.status === 'skipped'
    ) {
      // The served markup's disabled button, reproduced verbatim before and while the
      // first discovery runs. It becomes actionable only once the page knows what to
      // offer.
      return (
        <button
          type="button"
          className="button primary"
          data-handoff="offer"
          disabled
          aria-describedby="handoff-state"
        >
          {t('在 AgentTabset 中审查安装', 'Review installation in AgentTabset')}
        </button>
      );
    }

    if (probe.status === 'extension-missing') {
      const installUrl = bootstrap.extensionInstallUrl;
      if (installUrl === null) {
        return (
          <button
            type="button"
            className="button primary"
            disabled
            aria-describedby="handoff-state"
          >
            {t('安装 AgentTabset 插件', 'Install AgentTabset')}
          </button>
        );
      }
      return (
        <a
          className="button primary"
          data-handoff="install-extension"
          href={installUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('安装 AgentTabset 插件', 'Install AgentTabset')}
        </a>
      );
    }

    // `multiple` always has a selected provider; a defensive miss falls back to the
    // disabled button rather than offering an unaddressed action.
    if (chosen === undefined) {
      return (
        <button
          type="button"
          className="button primary"
          data-handoff="offer"
          disabled
          aria-describedby="handoff-state"
        >
          {t('在 AgentTabset 中审查安装', 'Review installation in AgentTabset')}
        </button>
      );
    }

    if (chosen.status === 'probe-error') {
      return (
        <button
          type="button"
          className="button primary"
          data-handoff="offer"
          onClick={onClick}
          disabled={offerDisabled}
          aria-describedby="handoff-state"
        >
          {t('在 AgentTabset 中审查安装', 'Review installation in AgentTabset')}
        </button>
      );
    }

    switch (chosen.action.kind) {
      case 'install':
        return (
          <button
            type="button"
            className="button primary"
            data-handoff="offer"
            onClick={onClick}
            disabled={offerDisabled}
            aria-describedby="handoff-state"
          >
            {t('安装 Adapter', 'Install adapter')}
          </button>
        );
      case 'update':
        return (
          <button
            type="button"
            className="button primary"
            data-handoff="offer"
            onClick={onClick}
            disabled={offerDisabled}
            aria-describedby="handoff-state"
          >
            {t('更新 Adapter（v', 'Update adapter (v')}
            {chosen.action.installedVersion} → v{packageVersion}
            {t('）', ')')}
          </button>
        );
      case 'reinstall':
        return (
          <button
            type="button"
            className="button primary"
            data-handoff="offer"
            onClick={onClick}
            disabled={offerDisabled}
            aria-describedby="handoff-state"
          >
            {t('重新安装 v', 'Reinstall v')}
            {packageVersion}
          </button>
        );
      case 'downgrade':
        // A downgrade needs an explicit second action, not a primary CTA: the status
        // region says a higher version is installed, and this button is the deliberate
        // way to switch to the older reviewed package.
        return (
          <button
            type="button"
            className="button"
            data-handoff="offer"
            onClick={onClick}
            disabled={offerDisabled}
            aria-describedby="handoff-state"
          >
            {t('切换至 v', 'Switch to v')}
            {packageVersion}
          </button>
        );
      case 'installed':
        // Nothing to install. Re-detection is offered beside the download fallback.
        return null;
      /* c8 ignore next 2 -- exhaustive over the action union */
      default:
        return null;
    }
  }

  function clientPicker(): ReactNode {
    if (probe?.status !== 'multiple') return null;
    return (
      <label className="handoff-client">
        {t('客户端', 'Client')}
        <select
          value={probe.selectedProviderId}
          onChange={(event) => onSelectProvider(event.currentTarget.value)}
        >
          {probe.providers.map((item) => (
            <option key={item.providerId} value={item.providerId}>
              {item.clientName}
              {item.status === 'probe-error' ? t('（状态不可用）', ' (status unavailable)') : ''}
            </option>
          ))}
        </select>
      </label>
    );
  }

  // While the first discovery is in flight the static message is kept, so hydration does
  // not flash a different sentence before a result exists. Once the reader acts on an
  // offer, that outcome takes precedence over the background status — except when a
  // refresh has confirmed the install: then the status is newer than the staging outcome
  // and wins.
  const message = (() => {
    if (
      state.status === 'staged' &&
      probe !== undefined &&
      chosen?.status === 'ready' &&
      chosen.action.kind === 'installed'
    ) {
      return probeMessage(probe, packageVersion);
    }
    if (state.status === 'unavailable' || state.status !== 'idle') {
      return messageFor(state);
    }
    if (probe === undefined || probe.status === 'checking') {
      return messageFor({ status: 'idle' });
    }
    return probeMessage(probe, packageVersion);
  })();

  const isTerminal =
    state.status === 'staged' ||
    state.status === 'failed' ||
    state.status === 'unconfirmed' ||
    chosen?.status === 'probe-error';

  const stateToneClass = (() => {
    if (
      state.status === 'staged' ||
      (state.status === 'idle' &&
        chosen?.status === 'ready' &&
        chosen.action.kind === 'installed' &&
        chosen.action.enabled)
    ) {
      return ' handoff-state-ok';
    }
    if (state.status === 'failed') return ' handoff-state-danger';
    if (
      state.status === 'unconfirmed' ||
      chosen?.status === 'probe-error' ||
      (state.status === 'idle' &&
        chosen?.status === 'ready' &&
        (chosen.action.kind === 'downgrade' ||
          chosen.action.kind === 'reinstall' ||
          (chosen.action.kind === 'installed' && !chosen.action.enabled) ||
          !chosen.downloadPermission))
    ) {
      return ' handoff-state-warn';
    }
    return '';
  })();

  const showRecheck = probeEligible && probe !== undefined && probe.status !== 'checking';

  return (
    <>
      {clientPicker()}
      <div className="actions">
        {primaryAction()}
        {/*
          Rendered here as well as in the generated markup. React replaces the island's
          children on hydration, so an element the generator emits but this component omits
          would vanish the moment JavaScript loaded — silently removing the download
          fallback that readers without a working handoff depend on.
        */}
        <a className="button" href={packagePath}>
          {t('下载 JSON', 'Download JSON')}
        </a>
        {showRecheck ? (
          <button
            type="button"
            className="button"
            data-handoff="recheck"
            onClick={() => runProbe({ force: true })}
          >
            {t('重新检测', 'Check again')}
          </button>
        ) : null}
      </div>
      {/*
        polite rather than assertive: the state changes once per attempt, and interrupting
        a screen reader mid-sentence would be worse than a short delay. `role="status"` is
        what makes the change announced without moving focus, which would lose the reader's
        place in the page.
      */}
      <p
        id="handoff-state"
        role="status"
        aria-live="polite"
        className={`handoff-state${isTerminal ? ' terminal' : ''}${stateToneClass}`}
      >
        {message}
      </p>
    </>
  );
}
