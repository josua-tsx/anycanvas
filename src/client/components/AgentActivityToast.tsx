import { AlertTriangle, Check, Loader2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { AgentActivityEvent, AgentActivitySnapshot, Artboard } from '../../shared/types.js';
import { formatAgentActionLabel, parseAgentErrorText } from '../lib/agent-hub-activity.js';

export const AGENT_TOAST_DONE_FADE_MS = 4_000;

export interface AgentActivityToastProps {
  workspaceMode: 'design' | 'prototype';
  activeBoardId: string | null;
  artboards: Artboard[];
  agentActivity: AgentActivitySnapshot;
  rightDrawer: string | null;
  rightDrawerWidth: number;
  onOpenAgentHub: () => void;
}

function isEventForActiveBoard(
  event: AgentActivityEvent,
  activeBoardId: string | null,
  snapshotBoardId: string | null,
): boolean {
  if (!activeBoardId) {
    return event.boardId === null;
  }
  if (event.boardId === activeBoardId) {
    return true;
  }
  return event.boardId === null && (snapshotBoardId === null || snapshotBoardId === activeBoardId);
}

type ToastState =
  | { kind: 'active'; event: AgentActivityEvent; text: string }
  | { kind: 'waiting'; event: AgentActivityEvent; text: string }
  | { kind: 'error'; event: AgentActivityEvent; text: string }
  | { kind: 'done'; event: AgentActivityEvent; text: string };

export function AgentActivityToast({
  workspaceMode,
  activeBoardId,
  artboards,
  agentActivity,
  rightDrawer,
  rightDrawerWidth,
  onOpenAgentHub,
}: AgentActivityToastProps) {
  const [dismissedEventId, setDismissedEventId] = useState<string | null>(null);
  const [expiredDoneEventId, setExpiredDoneEventId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const artboardTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of artboards) {
      map.set(a.id, a.title);
    }
    return map;
  }, [artboards]);

  const boardEvents = useMemo(
    () =>
      agentActivity.recentEvents.filter((ev) =>
        isEventForActiveBoard(ev, activeBoardId, agentActivity.boardId),
      ),
    [agentActivity.recentEvents, agentActivity.boardId, activeBoardId],
  );

  const latestEvent = boardEvents[0] ?? null;

  const waitingUntilMs = agentActivity.waitingUntil ? Date.parse(agentActivity.waitingUntil) : NaN;
  const hasActiveWaitHold =
    Number.isFinite(waitingUntilMs) &&
    waitingUntilMs > nowMs &&
    (!activeBoardId || agentActivity.boardId === null || agentActivity.boardId === activeBoardId);

  // Re-evaluate when waitingUntil expires so the toast transitions cleanly to settled/faded.
  useEffect(() => {
    if (!Number.isFinite(waitingUntilMs) || waitingUntilMs <= Date.now()) {
      return;
    }
    const delay = Math.max(0, waitingUntilMs - Date.now() + 20);
    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
    }, delay);
    return () => window.clearTimeout(timer);
  }, [waitingUntilMs]);

  const toastState = useMemo<ToastState | null>(() => {
    if (rightDrawer === 'connect-agent' || !latestEvent) {
      return null;
    }

    const screenTitle = latestEvent.artboardId
      ? (artboardTitleById.get(latestEvent.artboardId) ?? null)
      : null;

    if (latestEvent.status === 'running') {
      return {
        kind: 'active',
        event: latestEvent,
        text: `${formatAgentActionLabel(latestEvent.toolName, latestEvent.summary, {
          action: latestEvent.action,
          screenTitles: latestEvent.screenTitles,
          totalScreens: latestEvent.totalScreens,
          screenTitle,
          phase: 'running',
        })}…`,
      };
    }

    if (latestEvent.status === 'error') {
      if (dismissedEventId === latestEvent.id) {
        return null;
      }
      const actionLabel = formatAgentActionLabel(latestEvent.toolName, latestEvent.summary, {
        action: latestEvent.action,
        screenTitles: latestEvent.screenTitles,
        totalScreens: latestEvent.totalScreens,
        screenTitle,
        phase: 'error',
      });
      const detail =
        latestEvent.id === boardEvents[0]?.id && agentActivity.lastError
          ? parseAgentErrorText(agentActivity.lastError)
          : null;
      const text =
        detail && detail !== 'Unknown agent error' ? `${actionLabel}: ${detail}` : actionLabel;
      return {
        kind: 'error',
        event: latestEvent,
        text,
      };
    }

    if (hasActiveWaitHold) {
      return {
        kind: 'waiting',
        event: latestEvent,
        text: 'Waiting for screens…',
      };
    }

    if (dismissedEventId === latestEvent.id || expiredDoneEventId === latestEvent.id) {
      return null;
    }

    const finishedMs = Date.parse(latestEvent.finishedAt ?? latestEvent.startedAt);
    if (!Number.isFinite(finishedMs) || Date.now() - finishedMs > AGENT_TOAST_DONE_FADE_MS) {
      return null;
    }

    const baseLabel = formatAgentActionLabel(latestEvent.toolName, latestEvent.summary, {
      action: latestEvent.action,
      screenTitles: latestEvent.screenTitles,
      totalScreens: latestEvent.totalScreens,
      screenTitle,
      phase: 'ok',
    });
    const screenSuffix =
      latestEvent.toolName === 'create_artboards' &&
      latestEvent.screenTitles &&
      latestEvent.screenTitles.length > 0
        ? ` (${latestEvent.screenTitles.join(', ')})`
        : '';
    return {
      kind: 'done',
      event: latestEvent,
      text: `${baseLabel}${screenSuffix}`,
    };
  }, [
    rightDrawer,
    latestEvent,
    artboardTitleById,
    dismissedEventId,
    expiredDoneEventId,
    boardEvents,
    agentActivity.lastError,
    hasActiveWaitHold,
  ]);

  // Auto-fade completed non-hold events after AGENT_TOAST_DONE_FADE_MS.
  useEffect(() => {
    if (toastState?.kind !== 'done') {
      return;
    }
    const targetId = toastState.event.id;
    const finishedMs = Date.parse(toastState.event.finishedAt ?? toastState.event.startedAt);
    const remaining = Number.isFinite(finishedMs)
      ? Math.max(0, AGENT_TOAST_DONE_FADE_MS - (Date.now() - finishedMs))
      : AGENT_TOAST_DONE_FADE_MS;
    const timer = window.setTimeout(() => {
      setExpiredDoneEventId(targetId);
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [toastState]);

  if (!toastState) {
    return null;
  }

  const rightOffset = (workspaceMode === 'design' ? rightDrawerWidth : 0) + 16;
  const isError = toastState.kind === 'error';
  const isDone = toastState.kind === 'done';

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="agent-activity-toast"
      data-toast-state={toastState.kind}
      className="oc-agent-toast-morph oc-pop-in fixed bottom-4 z-[55] flex flex-col border select-none"
      style={{
        right: `${rightOffset}px`,
        background: 'var(--oc-surface)',
        borderColor: isError ? 'var(--oc-danger)' : 'var(--oc-border)',
        boxShadow: 'var(--oc-depth)',
        color: 'var(--oc-text)',
      }}
    >
      <div
        className={`oc-agent-toast-header min-h-10 shrink-0 flex items-center justify-center gap-1 ${
          isError || isDone ? 'pl-3 pr-1.5' : 'px-3.5'
        }`}
      >
        <button
          type="button"
          data-testid="agent-activity-toast-btn"
          onClick={onOpenAgentHub}
          className="oc-agent-toast-trigger min-w-0 flex-1 flex items-center justify-center gap-2 text-center cursor-pointer"
        >
          {isError ? (
            <AlertTriangle
              className="oc-agent-toast-icon w-4 h-4 shrink-0"
              style={{ color: 'var(--oc-danger)' }}
              aria-hidden="true"
            />
          ) : isDone ? (
            <Check
              className="oc-agent-toast-icon w-4 h-4 shrink-0"
              style={{ color: 'var(--oc-success)' }}
              aria-hidden="true"
            />
          ) : (
            <Loader2
              className="oc-agent-toast-icon oc-agent-toast-spin w-4 h-4 shrink-0"
              style={{ color: 'var(--oc-accent)' }}
              aria-hidden="true"
            />
          )}
          <span
            data-testid="agent-activity-toast-label"
            className="oc-agent-toast-label text-[12.5px] font-medium leading-[1.35] text-center"
          >
            {toastState.text}
          </span>
        </button>

        {(isError || isDone) && (
          <button
            type="button"
            data-testid="agent-activity-toast-dismiss"
            aria-label="Dismiss agent update"
            onClick={(e) => {
              e.stopPropagation();
              setDismissedEventId(toastState.event.id);
            }}
            className="w-6 h-6 rounded-full inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors hover:bg-[var(--oc-surface-2)]"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={onOpenAgentHub}
        tabIndex={-1}
        className="oc-agent-toast-expanded px-3.5 pb-3 pt-0.5 text-center cursor-pointer"
      >
        <span className="text-[11.5px] font-semibold" style={{ color: 'var(--oc-accent)' }}>
          Click to open Agent Hub
        </span>
      </button>
    </div>
  );
}
