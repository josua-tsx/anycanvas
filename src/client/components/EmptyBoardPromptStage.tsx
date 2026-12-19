import {
  Check,
  Copy,
  ExternalLink,
  Info,
  KeyRound,
  MessageSquareCode,
  Plus,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { type CSSProperties, useMemo, useRef, useState } from 'react';
import type { Board, WorkspaceRole } from '../../shared/types.js';
import {
  buildAgentConfigs,
  buildAgentSetupPrompt,
  buildCursorMcpDeepLink,
  CLIENT_SETUP_META,
  type SetupClientKey,
} from '../lib/agent-snippets.js';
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
  guestTokenLimitReached?: boolean;
  sidebarCollapsed?: boolean;
  rightDrawerWidth?: number;
  onTokenCreated?: (plaintextToken: string, tokenId?: string) => void;
  onOpenSignIn?: () => void;
  onReconnectWs: () => void;
  onAddScreenManually: () => Promise<void>;
  onOpenConnectAgent: () => void;
}

const LAUNCHPAD_TABS: Array<{ id: SetupClientKey; label: string; testId: string }> = [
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
  guestTokenLimitReached = false,
  sidebarCollapsed = false,
  rightDrawerWidth = 0,
  onTokenCreated,
  onOpenSignIn,
  onReconnectWs,
  onAddScreenManually,
  onOpenConnectAgent,
}: EmptyBoardPromptStageProps) {
  const [selectedClient, setSelectedClient] = useState<SetupClientKey>('antigravity');
  const [addingScreen, setAddingScreen] = useState(false);
  const [creatingToken, setCreatingToken] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const submittingRef = useRef(false);

  const isViewer = actorRole === 'viewer';
  const serverOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4321';
  const configs = useMemo(
    () =>
      buildAgentConfigs(serverOrigin, {
        bearerToken: createdToken,
        requireAuth: cloudAuthEnabled,
      }),
    [serverOrigin, createdToken, cloudAuthEnabled],
  );
  const cursorDeepLink = useMemo(
    () =>
      buildCursorMcpDeepLink(serverOrigin, {
        bearerToken: createdToken,
        requireAuth: cloudAuthEnabled,
      }),
    [serverOrigin, createdToken, cloudAuthEnabled],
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
  const activeMeta = CLIENT_SETUP_META[selectedClient];
  const activeSnippet = configs[selectedClient];
  const needsToken = cloudAuthEnabled && !createdToken;
  const showGuestTokenUsed = isGuest && guestTokenLimitReached && !createdToken && !isViewer;
  const hasReadyConfig = !isViewer && (!cloudAuthEnabled || Boolean(createdToken));

  const handleCopySnippet = async () => {
    const ok = await copyTextWithFallback(activeSnippet);
    if (ok) {
      setCopiedSnippet(true);
      window.setTimeout(() => setCopiedSnippet(false), 1800);
    }
  };

  const handleCopyPrompt = async () => {
    const prompt = buildAgentSetupPrompt(selectedClient, activeSnippet, activeBoard?.name, isGuest);
    const ok = await copyTextWithFallback(prompt);
    if (ok) {
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2000);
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
      onTokenCreated?.(res.token, res.summary.id);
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
      className={`fixed inset-0 ${sidebarCollapsed ? '' : 'lg:left-[264px]'} sm:right-[var(--oc-drawer-w)] z-10 flex items-start sm:items-center justify-center px-4 sm:px-6 pt-[72px] sm:pt-6 pb-[88px] sm:pb-6 pointer-events-none overflow-y-auto transition-[left,right] duration-200`}
    >
      <div className="w-[min(560px,100%)] text-center sm:my-auto pb-2 sm:pb-10 pointer-events-auto">
        <div className="flex justify-center scale-[0.86] sm:scale-100 origin-center">
          <AnimatedBoardSketch />
        </div>

        <h1
          className="text-[24px] sm:text-[30px] leading-[1.18] font-semibold tracking-[-0.9px] sm:tracking-[-1.2px] mt-2 sm:mt-5 mb-2"
          style={{ color: 'var(--oc-text)' }}
        >
          Connect Agent to start designing
        </h1>
        <p
          className="text-[13px] sm:text-[14px] leading-[1.55] sm:leading-[1.6] max-w-[420px] mx-auto mb-4 sm:mb-5"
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
          className="rounded-[20px] p-3.5 sm:p-4 text-left border space-y-3"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border-strong)',
            boxShadow: 'var(--oc-shadow-lg)',
          }}
        >
          {cloudAuthEnabled && !isViewer && !showGuestTokenUsed && (
            <div
              data-testid="empty-stage-stepper"
              className="flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 pb-2.5 border-b text-[11.5px] sm:text-[12px] whitespace-nowrap"
              style={{ borderColor: 'var(--oc-border)' }}
            >
              <span
                className="inline-flex items-center gap-1.5 font-semibold shrink-0"
                style={{ color: createdToken ? 'var(--oc-success)' : 'var(--oc-text)' }}
              >
                <span
                  className="oc-font-mono w-[18px] h-[18px] rounded-full inline-flex items-center justify-center text-[10.5px] font-bold shrink-0"
                  style={
                    createdToken
                      ? {
                          background: 'color-mix(in srgb, var(--oc-success) 14%, transparent)',
                          border:
                            '1px solid color-mix(in srgb, var(--oc-success) 40%, transparent)',
                          color: 'var(--oc-success)',
                        }
                      : {
                          background: 'var(--oc-brand)',
                          border: '1px solid var(--oc-brand)',
                          color: '#ffffff',
                        }
                  }
                >
                  {createdToken ? <Check className="w-3 h-3" strokeWidth={3} /> : '1'}
                </span>
                <span>{createdToken ? 'Token ready' : 'Generate token'}</span>
              </span>
              <span
                className="w-3 sm:w-[18px] h-px shrink-0"
                style={{ background: 'var(--oc-border-strong)' }}
                aria-hidden="true"
              />
              <span
                className="inline-flex items-center gap-1.5 font-semibold shrink-0"
                style={{ color: createdToken ? 'var(--oc-text)' : 'var(--oc-text-subtle)' }}
              >
                <span
                  className="oc-font-mono w-[18px] h-[18px] rounded-full inline-flex items-center justify-center text-[10.5px] font-bold border shrink-0"
                  style={
                    createdToken
                      ? {
                          background: 'var(--oc-brand)',
                          borderColor: 'var(--oc-brand)',
                          color: '#ffffff',
                        }
                      : {
                          background: 'var(--oc-surface-2)',
                          borderColor: 'var(--oc-border-strong)',
                          color: 'var(--oc-text-muted)',
                        }
                  }
                >
                  2
                </span>
                <span>Connect {activeMeta.label}</span>
              </span>
              <span
                className="hidden sm:inline ml-auto text-[11px] font-medium shrink-0"
                style={{ color: createdToken ? 'var(--oc-success)' : 'var(--oc-text-subtle)' }}
              >
                {createdToken ? 'Shown once' : '~30 sec setup'}
              </span>
            </div>
          )}

          {showGuestTokenUsed ? (
            <div className="space-y-3">
              <div
                data-testid="empty-stage-guest-token-used"
                className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-3.5 p-3 rounded-[12px] border"
                style={{
                  background: 'var(--oc-bg)',
                  borderColor: 'var(--oc-border)',
                }}
              >
                <div className="flex items-start gap-2.5">
                  <Info
                    className="w-4 h-4 mt-0.5 shrink-0"
                    style={{ color: 'var(--oc-accent)' }}
                    aria-hidden="true"
                  />
                  <p
                    className="text-[12px] leading-[1.5] m-0"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    <strong className="font-semibold" style={{ color: 'var(--oc-text)' }}>
                      Guest token already generated.
                    </strong>{' '}
                    Paste the token you copied into your client config, or sign in free for
                    unlimited workspace tokens.
                  </p>
                </div>
                {onOpenSignIn && (
                  <button
                    type="button"
                    data-testid="empty-stage-guest-token-signin-btn"
                    onClick={onOpenSignIn}
                    className="oc-sky-cta w-full sm:w-auto h-[32px] sm:h-[30px] px-3 rounded-[9px] text-[11.5px] font-semibold shrink-0 cursor-pointer"
                  >
                    Sign in free
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2.5">
                <button
                  type="button"
                  data-testid="empty-stage-open-connect-drawer-btn"
                  onClick={onOpenConnectAgent}
                  className="h-9 px-3 rounded-[10px] border text-[12px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-active)]"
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
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 w-full">
                <div
                  role="tablist"
                  aria-label="MCP client"
                  className="inline-flex items-center gap-[2px] sm:gap-[3px] p-[3px] rounded-[10px] min-w-0"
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
                          setCopiedPrompt(false);
                        }}
                        className="px-2 sm:px-2.5 py-[5px] rounded-[8px] text-[11px] sm:text-[11.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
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

                <button
                  type="button"
                  data-testid="empty-stage-open-connect-drawer-btn"
                  onClick={onOpenConnectAgent}
                  className="inline-flex items-center h-[28px] px-2 sm:px-2.5 rounded-[8px] border text-[11px] sm:text-[11.5px] font-medium cursor-pointer transition-colors hover:bg-[var(--oc-active)] whitespace-nowrap shrink-0"
                  style={{
                    background: 'transparent',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text-muted)',
                  }}
                >
                  <span className="sm:hidden">More</span>
                  <span className="hidden sm:inline">All clients</span>
                </button>
              </div>

              <div
                className="rounded-[14px] border overflow-hidden"
                style={{
                  background: 'var(--oc-bg)',
                  borderColor: 'var(--oc-border)',
                }}
              >
                <div
                  className="flex items-center justify-between gap-2 px-3.5 py-[7px] border-b text-[11px]"
                  style={{
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text-subtle)',
                  }}
                >
                  <span className="oc-font-mono truncate">{activeMeta.configPath}</span>
                  {needsToken ? (
                    <span className="shrink-0">Token required</span>
                  ) : (
                    <button
                      type="button"
                      data-testid="empty-stage-copy-mcp-btn"
                      onClick={() => void handleCopySnippet()}
                      className="shrink-0 inline-flex items-center gap-1 font-semibold cursor-pointer border-0 bg-transparent p-0 transition-opacity hover:opacity-80"
                      style={{
                        color: copiedSnippet ? 'var(--oc-success)' : 'var(--oc-text-muted)',
                      }}
                    >
                      {copiedSnippet ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedSnippet ? 'Copied' : activeMeta.copyLabel}</span>
                    </button>
                  )}
                </div>

                <pre
                  data-testid="empty-stage-mcp-snippet"
                  className="oc-font-mono m-0 py-2.5 px-3 sm:py-3 sm:px-3.5 text-[10.5px] sm:text-[11.2px] leading-[1.58] whitespace-pre overflow-x-auto select-all"
                  style={{ color: 'var(--oc-text)' }}
                >
                  <code>{activeSnippet}</code>
                </pre>
              </div>

              {!isViewer && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-0.5">
                  <div className="flex flex-col sm:inline-flex sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
                    {needsToken ? (
                      <button
                        type="button"
                        data-testid="empty-stage-create-token-btn"
                        disabled={creatingToken}
                        onClick={() => void handleCreateAndCopyToken()}
                        className="oc-sky-cta w-full sm:w-auto h-9 px-3.5 rounded-[10px] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>{creatingToken ? 'Generating…' : '1. Generate access token'}</span>
                      </button>
                    ) : hasReadyConfig ? (
                      <>
                        <button
                          type="button"
                          data-testid="empty-stage-copy-prompt-btn"
                          onClick={() => void handleCopyPrompt()}
                          className="oc-sky-cta w-full sm:w-auto h-9 px-3.5 rounded-[10px] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {copiedPrompt ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <MessageSquareCode className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedPrompt ? 'Prompt copied' : 'Copy prompt for agent'}</span>
                        </button>
                        {selectedClient === 'cursor' && (
                          <a
                            href={cursorDeepLink}
                            data-testid="empty-stage-add-to-cursor-btn"
                            className="w-full sm:w-auto h-9 px-3 rounded-[10px] border text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors hover:opacity-90"
                            style={{
                              background: 'var(--oc-surface-2)',
                              borderColor: 'var(--oc-border-strong)',
                              color: 'var(--oc-text)',
                            }}
                          >
                            <ExternalLink
                              className="w-3.5 h-3.5"
                              style={{ color: 'var(--oc-accent)' }}
                            />
                            <span>Add to Cursor</span>
                          </a>
                        )}
                      </>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    data-testid="empty-stage-add-blank-btn"
                    disabled={addingScreen}
                    onClick={() => void handleAddScreen()}
                    className="w-full sm:w-auto h-9 px-3 rounded-[10px] border text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors hover:opacity-90"
                    style={{
                      background: hasReadyConfig ? 'transparent' : 'var(--oc-surface-2)',
                      borderColor: hasReadyConfig ? 'var(--oc-border)' : 'var(--oc-border-strong)',
                      color: hasReadyConfig ? 'var(--oc-text-muted)' : 'var(--oc-text)',
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {addingScreen
                        ? 'Adding…'
                        : hasReadyConfig
                          ? 'Blank screen'
                          : 'Add blank screen'}
                    </span>
                  </button>
                </div>
              )}
            </>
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
