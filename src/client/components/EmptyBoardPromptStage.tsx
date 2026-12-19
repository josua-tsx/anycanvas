import { Check, Copy, KeyRound, Plus, RefreshCw, WifiOff } from 'lucide-react';
import { type CSSProperties, useMemo, useRef, useState } from 'react';
import type { Board, WorkspaceRole } from '../../shared/types.js';
import { buildAgentConfigs } from '../lib/agent-snippets.js';
import * as api from '../lib/api.js';
import type { WsConnectionStatus } from '../lib/ws.js';
import { AnimatedBoardSketch } from './AnimatedBoardSketch.js';
import { CloudEmblem } from './CloudEmblem.js';

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export interface EmptyBoardPromptStageProps {
  mode: 'loading' | 'load-error' | 'empty';
  activeBoard: Board | null;
  wsStatus: WsConnectionStatus;
  boardLoadError?: string | null;
  onRetryBoardLoad?: () => void;
  actorRole?: WorkspaceRole | null;
  cloudAuthEnabled?: boolean;
  isGuest?: boolean;
  sidebarCollapsed?: boolean;
  rightDrawerWidth?: number;
  onTokenCreated?: (plaintextToken: string) => void;
  onOpenSignIn?: () => void;
  onReconnectWs: () => void;
  onAddScreenManually: () => Promise<void>;
  onOpenConnectAgent: () => void;
}

type LaunchpadClientTab = 'antigravity' | 'cursor' | 'claudeCode';

const LAUNCHPAD_TABS: Array<{ id: LaunchpadClientTab; label: string; testId: string }> = [
  { id: 'antigravity', label: 'Antigravity', testId: 'empty-stage-tab-antigravity' },
  { id: 'cursor', label: 'Cursor', testId: 'empty-stage-tab-cursor' },
  { id: 'claudeCode', label: 'Claude Code', testId: 'empty-stage-tab-claude' },
];

export function EmptyBoardPromptStage({
  mode,
  activeBoard,
  wsStatus,
  boardLoadError = null,
  onRetryBoardLoad,
  actorRole = 'owner',
  cloudAuthEnabled = false,
  isGuest = false,
  sidebarCollapsed = false,
  rightDrawerWidth = 0,
  onTokenCreated,
  onOpenSignIn,
  onReconnectWs,
  onAddScreenManually,
  onOpenConnectAgent,
}: EmptyBoardPromptStageProps) {
  const [selectedClient, setSelectedClient] = useState<LaunchpadClientTab>('antigravity');
  const [addingScreen, setAddingScreen] = useState(false);
  const [creatingToken, setCreatingToken] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const submittingRef = useRef(false);

  const isViewer = actorRole === 'viewer';
  const configs = useMemo(
    () =>
      buildAgentConfigs(
        typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4321',
        {
          bearerToken: createdToken,
          requireAuth: cloudAuthEnabled,
        },
      ),
    [createdToken, cloudAuthEnabled],
  );

  if (mode === 'loading') {
    return (
      <div
        data-testid="empty-stage-loading"
        aria-busy="true"
        aria-live="polite"
        className="canvas-grid-bg fixed inset-0 z-[45] flex items-center justify-center p-6 pointer-events-auto"
        style={{ backgroundColor: 'var(--oc-bg)' }}
      >
        <div className="w-[min(420px,100%)] text-center flex flex-col items-center">
          <CloudEmblem variant="tile" size={44} className="mb-5" />
          <h1
            className="text-[24px] max-sm:text-[20px] font-semibold tracking-[-0.03em] mb-2"
            style={{ color: 'var(--oc-text)' }}
          >
            Opening {activeBoard?.name ?? 'board'}
          </h1>
          <p
            className="text-[13.5px] leading-[1.55] max-w-[340px] mx-auto mb-5"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            Retrieving your screens and design system.
          </p>
          <div className="oc-loading-shimmer w-[180px] h-[3px] rounded-full" aria-hidden="true" />
        </div>
      </div>
    );
  }

  if (mode === 'load-error') {
    return (
      <div
        data-testid="empty-stage-load-error"
        role="alert"
        className="canvas-grid-bg fixed inset-0 z-[45] flex items-center justify-center p-6 pointer-events-auto"
        style={{ backgroundColor: 'var(--oc-bg)' }}
      >
        <div className="w-[min(420px,100%)] text-center flex flex-col items-center">
          <CloudEmblem variant="tile" size={44} className="mb-5" />
          <h1
            className="text-[22px] max-sm:text-[19px] font-semibold tracking-[-0.03em] mb-2"
            style={{ color: 'var(--oc-text)' }}
          >
            Couldn’t open {activeBoard?.name ?? 'board'}
          </h1>
          <p
            className="text-[13.5px] leading-[1.55] max-w-[360px] mx-auto mb-5"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            {boardLoadError || 'A network or server error prevented loading this board.'}
          </p>
          <button
            type="button"
            data-testid="retry-board-load-btn"
            onClick={() => onRetryBoardLoad?.()}
            className="oc-sky-cta h-9 px-4 rounded-full text-[13px] font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  const isDisconnected = wsStatus === 'disconnected';

  const activeSnippet = configs[selectedClient];

  const handleCopySnippet = async () => {
    const ok = await copyTextWithFallback(activeSnippet);
    if (ok) {
      setCopiedSnippet(true);
      window.setTimeout(() => setCopiedSnippet(false), 1800);
    }
  };

  const handleCreateAndCopyToken = async () => {
    if (!cloudAuthEnabled || isViewer || creatingToken) {
      return;
    }
    setCreatingToken(true);
    setActionError(null);
    try {
      const res = await api.createPersonalAccessToken('Canvas Agent');
      setCreatedToken(res.token);
      onTokenCreated?.(res.token);
      const copied = await copyTextWithFallback(res.token);
      if (copied) {
        setCopiedToken(true);
        window.setTimeout(() => setCopiedToken(false), 2000);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create access token.');
    } finally {
      setCreatingToken(false);
    }
  };

  const handleAddScreen = async () => {
    if (submittingRef.current || isViewer) {
      return;
    }
    submittingRef.current = true;
    setAddingScreen(true);
    setActionError(null);
    try {
      await onAddScreenManually();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to create board or screen.');
    } finally {
      submittingRef.current = false;
      setAddingScreen(false);
    }
  };

  return (
    <div
      data-testid="empty-board-prompt-stage"
      style={{ '--oc-drawer-w': `${rightDrawerWidth}px` } as CSSProperties}
      className={`fixed inset-0 ${sidebarCollapsed ? '' : 'lg:left-[264px]'} sm:right-[var(--oc-drawer-w)] z-10 flex items-center justify-center p-6 pointer-events-none overflow-y-auto transition-[left,right] duration-200`}
    >
      <div className="w-[min(560px,100%)] text-center my-auto pb-10 pointer-events-auto">
        <AnimatedBoardSketch />

        <h1
          className="text-[30px] max-sm:text-[25px] font-semibold tracking-[-1.2px] mt-5 mb-2"
          style={{ color: 'var(--oc-text)' }}
        >
          Connect Agent to start designing
        </h1>
        <p
          className="text-[14px] leading-[1.6] max-w-[420px] mx-auto mb-5"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          {isViewer
            ? 'This board has no screens yet. Ask an editor or owner to push screens via MCP.'
            : 'Paste this MCP config into Cursor, Codex, Antigravity, or any MCP agent and prompt your first screen.'}
        </p>

        {isDisconnected && (
          <div
            data-testid="empty-stage-disconnected-banner"
            role="status"
            className="mb-4 px-3.5 py-2.5 rounded-xl border inline-flex items-center gap-2.5 text-[12px]"
            style={{
              background: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text-muted)',
            }}
          >
            <WifiOff className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--oc-accent)' }} />
            <span>Live sync reconnecting…</span>
            <button
              type="button"
              onClick={onReconnectWs}
              className="underline font-semibold cursor-pointer"
              style={{ color: 'var(--oc-text)' }}
            >
              Reconnect
            </button>
          </div>
        )}

        {actionError && (
          <p
            data-testid="empty-stage-error"
            role="alert"
            className="text-[12.5px] font-medium mb-3"
            style={{ color: 'var(--oc-danger)' }}
          >
            {actionError}
          </p>
        )}

        <div
          data-testid="empty-stage-connect-card"
          className="rounded-[20px] p-4 text-left border space-y-3"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border-strong)',
            boxShadow: 'var(--oc-shadow-lg)',
          }}
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div
              role="tablist"
              aria-label="MCP client"
              className="inline-flex items-center gap-[3px] p-[3px] rounded-[10px]"
              style={{
                background: 'var(--oc-seg-track)',
                border: '1px solid var(--oc-border)',
              }}
            >
              {LAUNCHPAD_TABS.map((tab) => {
                const active = selectedClient === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={tab.testId}
                    onClick={() => {
                      setSelectedClient(tab.id);
                      setCopiedSnippet(false);
                    }}
                    className="px-2.5 py-[5px] rounded-[8px] text-[11.5px] font-semibold cursor-pointer transition-colors"
                    style={{
                      background: active ? 'var(--oc-seg-active-bg)' : 'transparent',
                      boxShadow: active ? 'var(--oc-seg-active-shadow)' : 'none',
                      color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                    }}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="empty-stage-open-connect-drawer-btn"
                onClick={onOpenConnectAgent}
                className="h-[30px] px-2.5 rounded-[9px] border text-[11.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
                style={{
                  background: 'transparent',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text-muted)',
                }}
              >
                All clients
              </button>
              <button
                type="button"
                data-testid="empty-stage-copy-mcp-btn"
                onClick={() => void handleCopySnippet()}
                className="h-[30px] px-3 rounded-[9px] border text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors hover:opacity-90"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border-strong)',
                  color: 'var(--oc-text)',
                }}
              >
                {copiedSnippet ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedSnippet ? 'Copied' : 'Copy config'}</span>
              </button>
            </div>
          </div>

          <pre
            data-testid="empty-stage-mcp-snippet"
            className="oc-font-mono m-0 py-3.5 px-4 rounded-[14px] border text-[11.5px] leading-[1.6] whitespace-pre-wrap break-words [overflow-wrap:anywhere] overflow-x-hidden select-all"
            style={{
              background: 'var(--oc-bg)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-text)',
            }}
          >
            <code className="break-all">{activeSnippet}</code>
          </pre>

          {!isViewer && (
            <div className="flex items-center justify-between gap-2.5 flex-wrap pt-0.5">
              {cloudAuthEnabled ? (
                <button
                  type="button"
                  data-testid="empty-stage-create-token-btn"
                  disabled={creatingToken}
                  onClick={() => void handleCreateAndCopyToken()}
                  className="oc-sky-cta h-9 px-3.5 rounded-[10px] text-[12.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {copiedToken ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <KeyRound className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {creatingToken
                      ? 'Creating…'
                      : copiedToken
                        ? 'Token copied'
                        : 'Create & copy access token'}
                  </span>
                </button>
              ) : (
                <span className="text-[11.5px]" style={{ color: 'var(--oc-text-subtle)' }}>
                  Endpoint: {configs.mcpUrl}
                </span>
              )}

              <button
                type="button"
                data-testid="empty-stage-add-blank-btn"
                disabled={addingScreen}
                onClick={() => void handleAddScreen()}
                className="h-9 px-3.5 rounded-[10px] border text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors hover:opacity-90"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border-strong)',
                  color: 'var(--oc-text)',
                }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{addingScreen ? 'Adding…' : 'Add blank screen'}</span>
              </button>
            </div>
          )}
        </div>

        {isGuest && (
          <div
            data-testid="empty-stage-guest-note"
            className="mt-3.5 inline-flex items-center justify-center gap-1.5 flex-wrap text-[12px]"
            style={{ color: 'var(--oc-text-subtle)' }}
          >
            <span>24h guest playground.</span>
            {onOpenSignIn && (
              <button
                type="button"
                data-testid="empty-stage-guest-signin-btn"
                onClick={onOpenSignIn}
                className="border-0 bg-transparent p-0 font-semibold text-[12px] cursor-pointer underline underline-offset-[3px] hover:opacity-85"
                style={{ color: 'var(--oc-accent)' }}
              >
                Sign in free to save your boards
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
