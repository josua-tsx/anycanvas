import { Activity, AlertTriangle, Check, ClipboardCopy, Info, Plug, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentActivitySnapshot,
  Artboard,
  GuestMode,
  WorkspaceRole,
  WorkspaceUsage,
} from '../../shared/types.js';
import {
  describeGuestLimitError,
  formatAgentActionLabel,
  groupAgentEventsBySession,
  parseAgentErrorText,
} from '../lib/agent-hub-activity.js';
import { AgentHubSetupSteps } from './AgentHubSetupSteps.js';

export interface ConnectAgentDrawerProps {
  serverOrigin: string;
  artboards?: Artboard[];
  agentActivity: AgentActivitySnapshot;
  requestedTab?: { tab: 'activity' | 'setup'; nonce: number } | null;
  cloudAuthEnabled?: boolean;
  createdBearerToken?: string | null;
  onOpenAccessTokens?: () => void;
  onShowArtboard?: (artboardId: string) => void;
  onVerifiedActivity?: (snapshot: AgentActivitySnapshot) => void;
  onClose: () => void;
  workspaceRole?: WorkspaceRole | null;
  guestMode?: GuestMode;
  usage?: WorkspaceUsage | null;
  onGuestSignIn?: () => void;
}

type HubTab = 'activity' | 'setup';

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return `${Math.floor(diffMin / 60)}h ago`;
}

export function ConnectAgentDrawer({
  serverOrigin,
  artboards = [],
  agentActivity,
  requestedTab = null,
  cloudAuthEnabled = false,
  createdBearerToken = null,
  onOpenAccessTokens,
  onShowArtboard,
  onVerifiedActivity,
  onClose,
  workspaceRole = null,
  guestMode = 'standard',
  usage = null,
  onGuestSignIn,
}: ConnectAgentDrawerProps) {
  const [hubTab, setHubTab] = useState<HubTab>(
    () =>
      requestedTab?.tab ??
      (agentActivity.status === 'idle' && agentActivity.recentEvents.length === 0
        ? 'setup'
        : 'activity'),
  );
  const [dismissedErrorKey, setDismissedErrorKey] = useState<string | null>(null);
  const [copiedError, setCopiedError] = useState(false);
  const [fallbackErrorText, setFallbackErrorText] = useState<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (requestedTab) {
      setHubTab(requestedTab.tab);
    }
  }, [requestedTab]);

  const handleClose = () => {
    onCloseRef.current();
    window.requestAnimationFrame(() => {
      const pill = document.querySelector<HTMLElement>('[data-testid="agent-status-pill"]');
      pill?.focus();
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        window.requestAnimationFrame(() => {
          const pill = document.querySelector<HTMLElement>('[data-testid="agent-status-pill"]');
          pill?.focus();
        });
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const artboardById = useMemo(() => {
    const map = new Map<string, Artboard>();
    for (const a of artboards) {
      map.set(a.id, a);
    }
    return map;
  }, [artboards]);

  const artboardIdByTitle = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of artboards) {
      map.set(a.title, a.id);
    }
    return map;
  }, [artboards]);

  const sessionGroups = useMemo(
    () => groupAgentEventsBySession(agentActivity.recentEvents),
    [agentActivity.recentEvents],
  );

  const latestEvent = agentActivity.recentEvents[0] ?? null;
  const latestErrorEvent = agentActivity.recentEvents.find((e) => e.status === 'error') ?? null;
  const activeErrorKey = latestErrorEvent?.id ?? agentActivity.lastError ?? null;
  const hasActiveError = Boolean(agentActivity.lastError) && activeErrorKey !== dismissedErrorKey;
  const waitingUntilMs = agentActivity.waitingUntil ? Date.parse(agentActivity.waitingUntil) : NaN;
  const isWaiting = Number.isFinite(waitingUntilMs) && waitingUntilMs > Date.now();
  const isWorking = agentActivity.activeCount > 0 || isWaiting;
  const isConnected =
    agentActivity.status !== 'idle' ||
    agentActivity.sessionCount > 0 ||
    agentActivity.recentEvents.length > 0;

  const targetArtboardId = agentActivity.artboardId ?? latestErrorEvent?.artboardId ?? null;
  const targetArtboardTitle = targetArtboardId
    ? (artboardById.get(targetArtboardId)?.title ?? null)
    : null;

  const guestLimitNotice =
    hasActiveError && onGuestSignIn && agentActivity.lastError
      ? describeGuestLimitError(agentActivity.lastError, { guestMode, usage })
      : null;

  const statusBadge = guestLimitNotice
    ? { label: 'Guest limit', bg: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }
    : hasActiveError
      ? { label: 'Update failed', bg: 'var(--oc-danger-bg)', color: 'var(--oc-danger)' }
      : isWorking
        ? { label: 'Working', bg: 'var(--oc-accent-soft)', color: 'var(--oc-accent)' }
        : isConnected
          ? { label: 'Connected', bg: 'var(--oc-success-bg)', color: 'var(--oc-success)' }
          : { label: 'Disconnected', bg: 'var(--oc-surface-2)', color: 'var(--oc-text-muted)' };

  const handleCopyError = async (raw: string) => {
    try {
      await navigator.clipboard.writeText(raw);
      setFallbackErrorText(null);
      setCopiedError(true);
      window.setTimeout(() => setCopiedError(false), 2000);
    } catch {
      setFallbackErrorText(raw);
    }
  };

  return (
    <aside
      data-testid="connect-agent-drawer"
      aria-label="Agent Hub"
      className="sm:w-[340px] shrink-0 flex flex-col fixed inset-x-0 bottom-0 w-full h-auto max-h-[75dvh] rounded-t-[24px] border-t z-40 shadow-[var(--oc-depth)] sm:relative sm:inset-auto sm:h-full sm:my-0 sm:mr-0 sm:max-h-none sm:rounded-none sm:border-t-0 sm:z-20 sm:shadow-none overflow-hidden"
      style={{
        background: 'var(--oc-surface)',
        borderColor: 'var(--oc-border)',
        color: 'var(--oc-text)',
      }}
    >
      {/* Header */}
      <div className="px-[18px] pt-4 pb-3 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Plug className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-accent)' }} />
          <h2 className="text-[14.5px] font-bold tracking-[-0.015em] truncate">Agent Hub</h2>
          <span
            data-testid="agent-hub-status-badge"
            className="px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0"
            style={{ background: statusBadge.bg, color: statusBadge.color }}
          >
            {statusBadge.label}
          </span>
        </div>
        <button
          type="button"
          aria-label="Close Agent Hub"
          onClick={handleClose}
          className="oc-icon-orb !w-7 !h-7"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Tabs */}
      <div
        className="px-[18px] flex items-center gap-5 shrink-0"
        style={{ borderBottom: '1px solid var(--oc-border)' }}
      >
        <button
          type="button"
          data-testid="agent-hub-tab-activity"
          aria-pressed={hubTab === 'activity'}
          onClick={() => setHubTab('activity')}
          className="py-2.5 text-[12.5px] border-b-2 cursor-pointer transition-colors"
          style={{
            borderColor: hubTab === 'activity' ? 'var(--oc-brand)' : 'transparent',
            color: hubTab === 'activity' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            fontWeight: hubTab === 'activity' ? 700 : 500,
          }}
        >
          Activity
        </button>
        <button
          type="button"
          data-testid="agent-hub-tab-setup"
          aria-pressed={hubTab === 'setup'}
          onClick={() => setHubTab('setup')}
          className="py-2.5 text-[12.5px] border-b-2 cursor-pointer transition-colors"
          style={{
            borderColor: hubTab === 'setup' ? 'var(--oc-brand)' : 'transparent',
            color: hubTab === 'setup' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
            fontWeight: hubTab === 'setup' ? 700 : 500,
          }}
        >
          Setup
        </button>
      </div>

      {hubTab === 'activity' ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-[18px] space-y-5">
          {/* Live Status Card */}
          <div
            data-testid="agent-hub-session-card"
            role="status"
            className="rounded-2xl border p-4 space-y-2.5"
            style={{
              background:
                hasActiveError && !guestLimitNotice ? 'var(--oc-danger-bg)' : 'var(--oc-note-sky)',
              borderColor:
                hasActiveError && !guestLimitNotice
                  ? 'var(--oc-danger)'
                  : 'var(--oc-section-border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-bold tracking-[-0.01em] truncate">
                {isConnected
                  ? `${agentActivity.agentName || 'Agent'} connected`
                  : 'No agent connected'}
              </span>
            </div>

            {guestLimitNotice && agentActivity.lastError ? (
              <div data-testid="agent-hub-guest-limit-card" className="space-y-2.5 text-[12px]">
                <div className="flex items-start gap-2">
                  <Info
                    className="w-4 h-4 shrink-0 mt-0.5"
                    style={{ color: 'var(--oc-accent)' }}
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <div className="font-semibold" style={{ color: 'var(--oc-text)' }}>
                      {guestLimitNotice.title}
                    </div>
                    <p className="m-0 leading-[1.5]" style={{ color: 'var(--oc-text-muted)' }}>
                      {guestLimitNotice.detail}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    data-testid="agent-hub-guest-signin-btn"
                    onClick={onGuestSignIn}
                    className="oc-sky-cta h-7 px-3 rounded-lg text-[11.5px] font-semibold cursor-pointer"
                  >
                    Sign in free
                  </button>
                  <button
                    type="button"
                    data-testid="agent-hub-dismiss-error-btn"
                    onClick={() => setDismissedErrorKey(activeErrorKey)}
                    className="h-7 px-2.5 rounded-lg text-[11px] font-medium cursor-pointer"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Dismiss
                  </button>
                </div>
                <details className="oc-disclosure-details text-[11px]">
                  <summary className="cursor-pointer" style={{ color: 'var(--oc-text-muted)' }}>
                    Technical details
                  </summary>
                  <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[10.5px]">
                    {agentActivity.lastError}
                  </pre>
                </details>
              </div>
            ) : hasActiveError && agentActivity.lastError ? (
              <div data-testid="agent-hub-error-card" className="space-y-2 text-[12px]">
                <div className="flex items-start gap-1.5" style={{ color: 'var(--oc-danger)' }}>
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{parseAgentErrorText(agentActivity.lastError)}</span>
                </div>
                {targetArtboardId && targetArtboardTitle && onShowArtboard && (
                  <button
                    type="button"
                    onClick={() => onShowArtboard(targetArtboardId)}
                    className="text-[11.5px] font-medium cursor-pointer underline"
                    style={{ color: 'var(--oc-accent)' }}
                  >
                    Show {targetArtboardTitle}
                  </button>
                )}
                <details className="oc-disclosure-details text-[11px]">
                  <summary className="cursor-pointer" style={{ color: 'var(--oc-text-muted)' }}>
                    Technical details
                  </summary>
                  <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[10.5px]">
                    {agentActivity.lastError}
                  </pre>
                </details>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    data-testid="agent-hub-copy-error-btn"
                    onClick={() => void handleCopyError(agentActivity.lastError!)}
                    className="h-7 px-2.5 rounded-lg border text-[11px] inline-flex items-center gap-1 cursor-pointer"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  >
                    {copiedError ? (
                      <>
                        <Check className="w-3 h-3" style={{ color: 'var(--oc-success)' }} />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <ClipboardCopy className="w-3 h-3" />
                        <span>Copy error</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="agent-hub-dismiss-error-btn"
                    onClick={() => setDismissedErrorKey(activeErrorKey)}
                    className="h-7 px-2.5 rounded-lg text-[11px] font-medium cursor-pointer"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Dismiss
                  </button>
                </div>
                {fallbackErrorText !== null && (
                  <input
                    type="text"
                    readOnly
                    value={fallbackErrorText}
                    aria-label="Selectable error text"
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full rounded border px-2 py-1 text-[10.5px] font-mono"
                    style={{
                      background: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  />
                )}
              </div>
            ) : isWorking ? (
              <div className="space-y-1.5 text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
                <div>
                  {agentActivity.activeCount > 0 &&
                  (latestEvent?.toolName ?? agentActivity.toolName)
                    ? formatAgentActionLabel(
                        latestEvent?.toolName ?? agentActivity.toolName!,
                        latestEvent?.summary,
                        {
                          action: latestEvent?.action,
                          screenTitles: latestEvent?.screenTitles,
                          totalScreens: latestEvent?.totalScreens,
                          screenTitle: targetArtboardTitle,
                          phase: 'running',
                        },
                      )
                    : 'Waiting for screens…'}
                </div>
                {targetArtboardId && targetArtboardTitle && onShowArtboard && (
                  <button
                    type="button"
                    onClick={() => onShowArtboard(targetArtboardId)}
                    className="text-[11.5px] font-medium cursor-pointer underline"
                    style={{ color: 'var(--oc-accent)' }}
                  >
                    Show {targetArtboardTitle}
                  </button>
                )}
              </div>
            ) : isConnected ? (
              <p className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
                Ready for your next request.
              </p>
            ) : (
              <div className="space-y-2">
                <p className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
                  Open Setup to connect your editor to this workspace.
                </p>
                <button
                  type="button"
                  onClick={() => setHubTab('setup')}
                  className="oc-sky-cta h-8 px-3.5 rounded-full text-[11.5px] font-semibold cursor-pointer"
                >
                  Connection Setup
                </button>
              </div>
            )}
          </div>

          {/* Session-Grouped Activity */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span
                className="text-[11.5px] font-semibold"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                Activity
              </span>
              <span
                className="oc-font-mono text-[10.5px] tabular-nums"
                style={{ color: 'var(--oc-text-subtle)' }}
              >
                {agentActivity.recentEvents.length}
              </span>
            </div>

            {sessionGroups.length === 0 ? (
              <div
                data-testid="agent-hub-empty-activity"
                className="rounded-2xl border p-4 text-center space-y-1.5"
                style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
              >
                <Activity className="w-4 h-4 mx-auto" style={{ color: 'var(--oc-text-subtle)' }} />
                <div className="text-[12px] font-semibold">No agent updates yet</div>
                <div className="text-[11.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                  When an agent reads or changes this board, you’ll see plain-English updates here.
                </div>
              </div>
            ) : (
              <div data-testid="agent-hub-timeline" className="space-y-3">
                {sessionGroups.map((group, idx) => {
                  const list = (
                    <div className="space-y-1.5 pt-1">
                      {group.events.map((ev) => {
                        const screenTitle = ev.artboardId
                          ? (artboardById.get(ev.artboardId)?.title ?? null)
                          : null;
                        const phase =
                          ev.status === 'running'
                            ? 'running'
                            : ev.status === 'error'
                              ? 'error'
                              : 'ok';
                        const primaryLabel = formatAgentActionLabel(ev.toolName, ev.summary, {
                          action: ev.action,
                          screenTitles: ev.screenTitles,
                          totalScreens: ev.totalScreens,
                          screenTitle,
                          phase,
                        });
                        const chips = (ev.screenTitles ?? [])
                          .map((title) => ({
                            title,
                            id:
                              (ev.artboardId && screenTitle === title ? ev.artboardId : null) ??
                              artboardIdByTitle.get(title) ??
                              null,
                          }))
                          .filter((c) => c.title.length > 0);
                        return (
                          <div
                            key={ev.id}
                            className="rounded-xl border px-3 py-2 text-[11.5px] space-y-1.5"
                            style={{
                              background: 'var(--oc-bg)',
                              borderColor: 'var(--oc-border)',
                            }}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className="font-medium truncate"
                                style={{
                                  color:
                                    ev.status === 'error' ? 'var(--oc-danger)' : 'var(--oc-text)',
                                }}
                              >
                                {primaryLabel}
                              </span>
                              <span
                                className="oc-font-mono text-[10px] shrink-0"
                                style={{ color: 'var(--oc-text-subtle)' }}
                              >
                                {formatRelativeTime(ev.finishedAt ?? ev.startedAt)}
                              </span>
                            </div>

                            {chips.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {chips.map((chip) =>
                                  chip.id && onShowArtboard ? (
                                    <button
                                      key={chip.id}
                                      type="button"
                                      onClick={() => onShowArtboard(chip.id!)}
                                      className="px-2 py-0.5 rounded-full text-[10.5px] font-medium cursor-pointer transition-colors"
                                      style={{
                                        background: 'var(--oc-surface)',
                                        border: '1px solid var(--oc-border)',
                                        color: 'var(--oc-accent)',
                                      }}
                                    >
                                      {chip.title}
                                    </button>
                                  ) : (
                                    <span
                                      key={chip.title}
                                      className="px-2 py-0.5 rounded-full text-[10.5px]"
                                      style={{
                                        background: 'var(--oc-surface)',
                                        border: '1px solid var(--oc-border)',
                                        color: 'var(--oc-text-muted)',
                                      }}
                                    >
                                      {chip.title}
                                    </span>
                                  ),
                                )}
                              </div>
                            )}

                            <details className="oc-disclosure-details text-[10.5px]">
                              <summary
                                className="cursor-pointer select-none"
                                style={{ color: 'var(--oc-text-subtle)' }}
                              >
                                Technical details
                              </summary>
                              <div
                                className="mt-1.5 pt-1.5 space-y-1 font-mono"
                                style={{ borderTop: '1px solid var(--oc-border)' }}
                              >
                                <div style={{ color: 'var(--oc-accent)' }}>{ev.toolName}</div>
                                <div style={{ color: 'var(--oc-text-muted)' }}>{ev.summary}</div>
                              </div>
                            </details>
                          </div>
                        );
                      })}
                    </div>
                  );

                  if (idx === 0) {
                    return (
                      <div key={group.id} className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-semibold">
                          <span>{group.label}</span>
                          <span style={{ color: 'var(--oc-text-subtle)' }}>
                            {formatRelativeTime(group.latestAt)}
                          </span>
                        </div>
                        {list}
                      </div>
                    );
                  }

                  return (
                    <details
                      key={group.id}
                      className="oc-disclosure-details rounded-xl border p-2.5"
                      style={{ borderColor: 'var(--oc-border)' }}
                    >
                      <summary className="flex items-center justify-between text-[11.5px] font-semibold cursor-pointer">
                        <span>{group.label}</span>
                        <span style={{ color: 'var(--oc-text-subtle)' }}>
                          {formatRelativeTime(group.latestAt)}
                        </span>
                      </summary>
                      {list}
                    </details>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-[18px]">
          <AgentHubSetupSteps
            serverOrigin={serverOrigin}
            cloudAuthEnabled={cloudAuthEnabled}
            createdBearerToken={createdBearerToken}
            workspaceRole={workspaceRole}
            onOpenAccessTokens={onOpenAccessTokens}
            onVerified={(snapshot) => {
              onVerifiedActivity?.(snapshot);
              setHubTab('activity');
            }}
          />
        </div>
      )}
    </aside>
  );
}
