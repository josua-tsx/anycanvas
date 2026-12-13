import { AlertTriangle, ArrowRight, Check, Plus, RefreshCw, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Board, BoardBrief, WorkspaceRole } from '../../shared/types.js';
import type { WsConnectionStatus } from '../lib/ws.js';
import { CloudEmblem } from './CloudEmblem.js';

const SAMPLE_PROMPT =
  'Design a travel journal called Fieldnotes. Open with a story about walking the Kiso Valley at sunset.';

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
  mode: 'loading' | 'load-error' | 'empty-prompt';
  activeBoard: Board | null;
  briefs: BoardBrief[];
  wsStatus: WsConnectionStatus;
  boardLoadError?: string | null;
  onRetryBoardLoad?: () => void;
  actorRole?: WorkspaceRole | null;
  onReconnectWs: () => void;
  onSaveNewPrompt: (prompt: string) => Promise<void>;
  onUpdatePrompt: (briefId: string, prompt: string) => Promise<void>;
  onAddScreenManually: () => Promise<void>;
  onOpenConnectAgent: () => void;
}

export function EmptyBoardPromptStage({
  mode,
  activeBoard,
  briefs,
  wsStatus,
  boardLoadError = null,
  onRetryBoardLoad,
  actorRole = 'owner',
  onReconnectWs,
  onSaveNewPrompt,
  onUpdatePrompt,
  onAddScreenManually,
}: EmptyBoardPromptStageProps) {
  const latestBrief = briefs[0] ?? null;
  const [draft, setDraft] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addingScreen, setAddingScreen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [sketchKey, setSketchKey] = useState(0);
  const submittingRef = useRef(false);

  const isViewer = actorRole === 'viewer';

  useEffect(() => {
    setIsEditing(false);
    setSaveError(null);
    setDraft(latestBrief ? latestBrief.prompt : '');
  }, [latestBrief]);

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
            Retrieving your screens and saved prompt.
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

  const showSavedView = Boolean(latestBrief) && !isEditing && !saveError;
  const isError = Boolean(saveError);
  const isDisconnected = wsStatus === 'disconnected';

  const handleSave = async () => {
    if (submittingRef.current || isViewer) {
      return;
    }
    const trimmed = draft.trim();
    if (!trimmed) {
      setSaveError('Write a prompt or try the sample.');
      return;
    }
    submittingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      if (latestBrief && isEditing) {
        await onUpdatePrompt(latestBrief.id, trimmed);
      } else {
        await onSaveNewPrompt(trimmed);
      }
      setIsEditing(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save prompt.');
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  const handleCopy = async (text: string) => {
    const ok = await copyTextWithFallback(text);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleAddScreen = async () => {
    if (submittingRef.current || isViewer) {
      return;
    }
    submittingRef.current = true;
    setAddingScreen(true);
    setSaveError(null);
    try {
      await onAddScreenManually();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to create board or screen.');
    } finally {
      submittingRef.current = false;
      setAddingScreen(false);
    }
  };

  const heading = isDisconnected
    ? 'Agent disconnected'
    : isError
      ? 'Your prompt didn’t save'
      : showSavedView
        ? 'Prompt saved'
        : 'What do you want to design?';

  const subtitle = isDisconnected
    ? 'You can keep editing your prompt. Reconnect when you’re ready to build.'
    : isError
      ? 'Your text is still here. Try again or copy it before leaving this board.'
      : showSavedView
        ? 'Your prompt is ready. Ask your agent to start the first screen.'
        : 'Start with a prompt or try a sample. You can connect an agent later.';

  return (
    <div
      data-testid="empty-board-prompt-stage"
      className="fixed inset-0 lg:left-[264px] z-10 flex items-center justify-center p-6 pointer-events-none overflow-y-auto"
    >
      <div className="w-[min(524px,100%)] text-center my-auto pb-10 pointer-events-auto">
        {isDisconnected ? (
          <div
            data-testid="empty-stage-disconnected-banner"
            role="status"
            className="w-[66px] h-[66px] rounded-[22px] mx-auto flex items-center justify-center"
            style={{
              background: 'var(--oc-surface)',
              boxShadow: 'var(--oc-depth)',
              color: 'var(--oc-accent)',
            }}
          >
            <WifiOff className="w-7 h-7" />
          </div>
        ) : isError ? (
          <div
            data-testid="empty-stage-save-error"
            role="alert"
            className="w-[66px] h-[66px] rounded-[22px] mx-auto flex items-center justify-center"
            style={{
              background: 'var(--oc-surface)',
              boxShadow: 'var(--oc-depth)',
              color: 'var(--oc-alert)',
            }}
          >
            <AlertTriangle className="w-7 h-7" />
          </div>
        ) : showSavedView ? (
          <div
            className="w-[66px] h-[66px] rounded-[22px] mx-auto flex items-center justify-center"
            style={{
              background: 'var(--oc-surface)',
              boxShadow: 'var(--oc-depth)',
              color: 'var(--oc-accent)',
            }}
          >
            <Check className="w-7 h-7" />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setSketchKey((k) => k + 1)}
            aria-label="Replay illustration"
            title="Replay illustration"
            className="oc-replay mx-auto block cursor-pointer"
          >
            <svg
              key={sketchKey}
              className="w-[128px] h-[86px] max-sm:h-[68px] block mx-auto overflow-visible"
              style={{ color: 'var(--oc-accent)' }}
              aria-hidden="true"
              viewBox="0 0 128 86"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <g
                transform="rotate(-12 45 42)"
                stroke="var(--oc-text-subtle)"
                fill="var(--oc-surface)"
                strokeWidth="1.3"
              >
                <rect x="15" y="13" width="60" height="51" rx="6" />
                <path d="M16 24h57M23 32h13m-13 6h10" />
              </g>
              <g className="oc-sketch-pane">
                <rect x="36" y="20" width="72" height="51" rx="2" fill="var(--oc-soft)" />
              </g>
              <g className="oc-sketch-details">
                <path d="M37 31h70M47 40h25m-25 6h18" opacity="0.7" />
                <rect
                  x="47"
                  y="54"
                  width="14"
                  height="6"
                  rx="2"
                  fill="currentColor"
                  stroke="none"
                />
                <path d="M80 40h18v20H80Z" opacity="0.5" />
                <path d="m81 57 5-6 4 3 3-4 4 5" opacity="0.7" />
              </g>
              <path
                className="oc-sketch-handles"
                d="M33 17h6v6h-6ZM105 17h6v6h-6ZM33 68h6v6h-6Z"
                fill="var(--oc-bg)"
              />
              <path
                className="oc-sketch-pointer"
                d="m101 62 19 10-9 2-3 9Z"
                fill="var(--oc-accent)"
                stroke="var(--oc-bg)"
                strokeWidth="2"
              />
            </svg>
          </button>
        )}

        <h1
          role="status"
          className="text-[30px] max-sm:text-[25px] font-semibold tracking-[-1.2px] mt-5 mb-2.5"
          style={{ color: 'var(--oc-text)' }}
        >
          {heading}
        </h1>
        <p
          className="text-[14px] leading-[1.6] max-w-[390px] mx-auto mb-6"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          {subtitle}
        </p>

        {isError && saveError && (
          <p className="text-[12.5px] font-medium mb-3" style={{ color: 'var(--oc-alert)' }}>
            {saveError}
          </p>
        )}

        <div
          className="rounded-[22px] p-5 max-sm:p-4 text-left focus-within:outline-solid focus-within:outline-2 focus-within:outline-[var(--oc-accent)]"
          style={{
            background: 'var(--oc-surface)',
            boxShadow: 'var(--oc-depth)',
          }}
        >
          {showSavedView && latestBrief ? (
            <>
              <div
                data-testid="empty-stage-saved-prompt"
                className="min-h-[96px] text-[15px] leading-[1.6] whitespace-pre-wrap"
                style={{ color: 'var(--oc-text)' }}
              >
                {latestBrief.prompt}
              </div>
              <div className="flex items-center justify-between gap-2 mt-3">
                {!isViewer ? (
                  <button
                    type="button"
                    data-testid="empty-stage-edit-btn"
                    onClick={() => {
                      setDraft(latestBrief.prompt);
                      setIsEditing(true);
                      setSaveError(null);
                    }}
                    className="min-h-[42px] px-4 rounded-full text-[13px] font-semibold cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Edit prompt
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  data-testid="empty-stage-copy-btn"
                  onClick={() => void handleCopy(latestBrief.prompt)}
                  className="min-h-[42px] px-5 rounded-full text-[13px] font-semibold cursor-pointer transition-opacity hover:opacity-95"
                  style={{
                    background: 'var(--oc-brand)',
                    color: '#ffffff',
                  }}
                >
                  {copied ? 'Copied' : 'Copy prompt'}
                </button>
              </div>
            </>
          ) : (
            <>
              <label htmlFor="empty-stage-prompt-input" className="sr-only">
                First prompt
              </label>
              <textarea
                id="empty-stage-prompt-input"
                data-testid="empty-stage-prompt-input"
                value={draft}
                disabled={isViewer}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (saveError) setSaveError(null);
                }}
                placeholder="Describe your first screen…"
                className="w-full h-[96px] max-sm:h-[128px] resize-none bg-transparent border-0 outline-none text-[15px] max-sm:text-[16px] leading-[1.6]"
                style={{ color: 'var(--oc-text)' }}
              />
              <div className="flex items-center justify-between gap-2 mt-3">
                {isError || isDisconnected ? (
                  <button
                    type="button"
                    data-testid="empty-stage-copy-error-btn"
                    onClick={() => void handleCopy(draft)}
                    className="min-h-[42px] px-4 max-sm:px-3 rounded-full text-[13px] font-semibold cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    {copied ? 'Copied' : 'Copy text'}
                  </button>
                ) : !isViewer ? (
                  <button
                    type="button"
                    data-testid="empty-stage-sample-btn"
                    onClick={() => {
                      setDraft(SAMPLE_PROMPT);
                      setSaveError(null);
                    }}
                    className="min-h-[42px] px-4 max-sm:px-3 rounded-full text-[13px] font-semibold cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Try sample
                  </button>
                ) : (
                  <span />
                )}

                {isDisconnected ? (
                  <button
                    type="button"
                    data-testid="empty-stage-reconnect-btn"
                    onClick={onReconnectWs}
                    className="min-h-[42px] px-5 max-sm:px-4 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Reconnect</span>
                  </button>
                ) : (
                  !isViewer && (
                    <button
                      type="button"
                      data-testid={isError ? 'empty-stage-retry-btn' : 'empty-stage-save-btn'}
                      disabled={saving}
                      onClick={() => void handleSave()}
                      className="min-h-[42px] px-5 max-sm:px-4 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
                    >
                      <span>{saving ? 'Saving…' : isError ? 'Try again' : 'Save prompt'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )
                )}
              </div>
            </>
          )}
        </div>

        {!isViewer && (
          <button
            type="button"
            data-testid="empty-stage-add-screen-btn"
            disabled={addingScreen}
            onClick={() => void handleAddScreen()}
            className="mt-3 mx-auto min-h-[42px] px-4 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--oc-active)] transition-colors disabled:opacity-50"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <Plus className="w-4 h-4" />
            <span>Add screen manually</span>
          </button>
        )}
      </div>
    </div>
  );
}
