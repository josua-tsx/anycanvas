import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Board, BoardBrief, WorkspaceRole } from '../../shared/types.js';
import type { WsConnectionStatus } from '../lib/ws.js';
import { CloudEmblem } from './CloudEmblem.js';

const SAMPLE_PROMPT =
  'Design a 3-screen SaaS onboarding and billing workspace: Welcome overview, Plan comparison with annual toggle, and Checkout confirmation.';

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
  mode: 'loading' | 'empty-prompt';
  activeBoard: Board | null;
  briefs: BoardBrief[];
  wsStatus: WsConnectionStatus;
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
  actorRole = 'owner',
  onReconnectWs,
  onSaveNewPrompt,
  onUpdatePrompt,
  onAddScreenManually,
  onOpenConnectAgent,
}: EmptyBoardPromptStageProps) {
  const latestBrief = briefs[0] ?? null;
  const [draft, setDraft] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [addingScreen, setAddingScreen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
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
        className="fixed inset-0 z-20 flex items-center justify-center p-4 pointer-events-none"
      >
        <div
          className="rounded-2xl border px-6 py-5 shadow-lg flex items-center gap-3 pointer-events-auto"
          style={{
            backgroundColor: 'var(--oc-panel-strong)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-ink)',
          }}
        >
          <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--oc-brand-text)' }} />
          <span className="text-[13px] font-medium">Loading board...</span>
        </div>
      </div>
    );
  }

  const showSavedView = Boolean(latestBrief) && !isEditing && !saveError;

  const handleSave = async () => {
    if (submittingRef.current || isViewer) {
      return;
    }
    const trimmed = draft.trim();
    if (!trimmed) {
      setSaveError('Enter a prompt before saving.');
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

  return (
    <div
      data-testid="empty-board-prompt-stage"
      className="fixed inset-0 z-10 flex items-center justify-center p-4 sm:p-6 pointer-events-none overflow-y-auto"
    >
      <div
        className="w-full max-w-xl rounded-2xl border p-5 sm:p-7 shadow-xl pointer-events-auto"
        style={{
          backgroundColor: 'var(--oc-panel-strong)',
          borderColor: 'var(--oc-border)',
          color: 'var(--oc-ink)',
        }}
      >
        {wsStatus === 'disconnected' && (
          <div
            data-testid="empty-stage-disconnected-banner"
            role="status"
            className="mb-4 rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--oc-surface)',
              borderColor: 'var(--oc-warning)',
              color: 'var(--oc-ink)',
            }}
          >
            <div className="flex items-center gap-2 text-[12px] font-medium">
              <WifiOff className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-warning)' }} />
              <span>Connection lost. Your draft is preserved.</span>
            </div>
            <button
              type="button"
              data-testid="empty-stage-reconnect-btn"
              onClick={onReconnectWs}
              className="h-7 px-2.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              style={{
                backgroundColor: 'var(--oc-panel-strong)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-ink)',
              }}
            >
              <RefreshCw className="w-3 h-3" />
              Reconnect
            </button>
          </div>
        )}

        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CloudEmblem size={28} />
            <div>
              <h2 className="text-[16px] sm:text-[18px] font-semibold tracking-tight">
                {activeBoard ? activeBoard.name : 'Start a new board'}
              </h2>
              <p className="text-[12px]" style={{ color: 'var(--oc-ink-muted)' }}>
                Save an initial prompt for your MCP agent or add a screen manually.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenConnectAgent}
            className="h-8 px-2.5 rounded-lg border text-[11px] font-medium cursor-pointer shrink-0"
            style={{
              backgroundColor: 'var(--oc-surface)',
              borderColor: 'var(--oc-border)',
              color: 'var(--oc-ink)',
            }}
          >
            Connect Agent
          </button>
        </div>

        {saveError && (
          <div
            data-testid="empty-stage-save-error"
            role="alert"
            className="mt-4 rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--oc-surface)',
              borderColor: 'var(--oc-danger)',
              color: 'var(--oc-ink)',
            }}
          >
            <div
              className="flex items-center gap-2 text-[12px]"
              style={{ color: 'var(--oc-danger)' }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{saveError}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="empty-stage-copy-error-btn"
                onClick={() => void handleCopy(draft)}
                className="h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                style={{
                  backgroundColor: 'var(--oc-panel-strong)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-ink)',
                }}
              >
                <Copy className="w-3 h-3" />
                Copy text
              </button>
              <button
                type="button"
                data-testid="empty-stage-retry-btn"
                disabled={saving}
                onClick={() => void handleSave()}
                className="oc-sky-cta h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--oc-brand)',
                  color: '#ffffff',
                }}
              >
                <RefreshCw className="w-3 h-3" />
                Try again
              </button>
            </div>
          </div>
        )}

        {showSavedView && latestBrief ? (
          <div className="mt-4 space-y-3">
            <div
              data-testid="empty-stage-saved-prompt"
              className="rounded-xl border p-3.5 text-[13px] leading-relaxed whitespace-pre-wrap"
              style={{
                backgroundColor: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-ink)',
              }}
            >
              {latestBrief.prompt}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {!isViewer && (
                  <button
                    type="button"
                    data-testid="empty-stage-edit-btn"
                    onClick={() => {
                      setDraft(latestBrief.prompt);
                      setIsEditing(true);
                      setSaveError(null);
                    }}
                    className="h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-ink)',
                    }}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit prompt
                  </button>
                )}
                <button
                  type="button"
                  data-testid="empty-stage-copy-btn"
                  onClick={() => void handleCopy(latestBrief.prompt)}
                  className="h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-ink)',
                  }}
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy prompt'}
                </button>
              </div>

              {!isViewer && (
                <button
                  type="button"
                  data-testid="empty-stage-add-screen-btn"
                  disabled={addingScreen}
                  onClick={() => void handleAddScreen()}
                  className="h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--oc-surface)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-ink)',
                  }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add screen manually
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <label htmlFor="empty-stage-prompt-input" className="sr-only">
              Initial board prompt
            </label>
            <textarea
              id="empty-stage-prompt-input"
              data-testid="empty-stage-prompt-input"
              rows={4}
              value={draft}
              disabled={isViewer}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Describe the screens, layout, and user flows you want to design..."
              className="w-full rounded-xl border p-3 text-[13px] leading-relaxed resize-y"
              style={{
                backgroundColor: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-ink)',
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {!isViewer && (
                  <button
                    type="button"
                    data-testid="empty-stage-sample-btn"
                    onClick={() => {
                      setDraft(SAMPLE_PROMPT);
                      setSaveError(null);
                    }}
                    className="h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    style={{
                      backgroundColor: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-ink)',
                    }}
                  >
                    <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--oc-brand-text)' }} />
                    Try sample
                  </button>
                )}

                {!isViewer && (
                  <button
                    type="button"
                    data-testid="empty-stage-add-screen-btn"
                    disabled={addingScreen}
                    onClick={() => void handleAddScreen()}
                    className="h-8 px-3 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--oc-surface)',
                      borderColor: 'var(--oc-border)',
                      color: 'var(--oc-ink)',
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add screen manually
                  </button>
                )}
              </div>

              {!isViewer && (
                <button
                  type="button"
                  data-testid="empty-stage-save-btn"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="oc-sky-cta h-8 px-3.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--oc-brand)',
                    color: '#ffffff',
                  }}
                >
                  <Send className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : 'Save prompt'}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
