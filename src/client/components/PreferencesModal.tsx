import { Check, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  AgentActivitySnapshot,
  GuestMode,
  OAuthProvider,
  WorkspaceRole,
} from '../../shared/types.js';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence.js';
import type { AuthState } from '../hooks/useAuth.js';
import type { PreferencesTab } from '../hooks/usePreferences.js';
import { drawMistPreviewThumbnail } from '../lib/cloud-mist.js';
import type { UiThemePreference } from '../lib/ui-prefs.js';
import { CloudTokensSection } from './CloudTokensSection.js';

export interface PreferencesModalProps {
  open: boolean;
  tab: PreferencesTab;
  onChangeTab: (tab: PreferencesTab) => void;
  onClose: () => void;
  themePref: UiThemePreference;
  onSelectTheme: (pref: UiThemePreference) => void;
  cloudMotion: boolean;
  onChangeCloudMotion: (enabled: boolean) => void;
  reduceMotion: boolean;
  effectiveReduceMotion: boolean;
  onChangeReduceMotion: (enabled: boolean) => void;
  localDisplayName: string;
  onSaveDisplayName: (name: string) => Promise<void>;
  auth?: AuthState;
  agentActivity: AgentActivitySnapshot;
  cloudAuthEnabled?: boolean;
  isGuest?: boolean;
  guestMode?: GuestMode;
  activeTokens?: number;
  maxTokens?: number;
  lifetimeTokensCreated?: number;
  oauthProviders?: OAuthProvider[];
  workspaceName?: string | null;
  workspaceRole?: WorkspaceRole | null;
  onTokenCreated?: (token: string, tokenId?: string) => void;
  onTokenRevoked?: (tokenId: string) => void;
  onRefreshAuth?: () => Promise<void>;
}

function ThemePreviewThumb({ mode }: { mode: 'light' | 'dark' | 'system' }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) {
      return;
    }
    drawMistPreviewThumbnail(el, mode === 'dark' ? 'dark' : 'light');
  }, [mode]);

  return (
    <i
      className={`oc-theme-thumb ${mode === 'dark' ? 'is-dark' : mode === 'system' ? 'is-system' : ''}`}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} width={260} height={70} />
    </i>
  );
}

export function PreferencesModal({
  open,
  tab,
  onChangeTab,
  onClose,
  themePref,
  onSelectTheme,
  cloudMotion,
  onChangeCloudMotion,
  reduceMotion,
  effectiveReduceMotion,
  onChangeReduceMotion,
  localDisplayName,
  onSaveDisplayName,
  auth,
  agentActivity,
  cloudAuthEnabled = false,
  isGuest: isGuestProp,
  guestMode = 'standard',
  activeTokens = 0,
  maxTokens,
  lifetimeTokensCreated = 0,
  oauthProviders = [],
  workspaceName = null,
  workspaceRole = null,
  onTokenCreated,
  onTokenRevoked,
  onRefreshAuth,
}: PreferencesModalProps) {
  const isCloud = Boolean(auth?.required) || cloudAuthEnabled;
  const isGuest = isGuestProp ?? auth?.workspace?.kind === 'guest';
  const currentName = auth?.required
    ? (auth?.user?.name ?? '')
    : localDisplayName.trim() || 'Local Studio';

  const [nameInput, setNameInput] = useState(currentName);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);
  const currentNameRef = useRef(currentName);
  currentNameRef.current = currentName;

  useEffect(() => {
    if (open) {
      setNameInput(currentNameRef.current);
      setNameError(null);
      setNameSaved(false);
    }
  }, [open]);

  const presence = useAnimatedPresence(open, 175);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!presence.mounted) {
    return null;
  }

  const previewLabel = nameInput.trim() || currentName;
  const initial = (previewLabel[0] ?? auth?.user?.email?.[0] ?? 'O').toUpperCase();
  const resolvedWorkspaceName = workspaceName ?? auth?.workspace?.name ?? 'Personal';
  const resolvedRole = workspaceRole ?? auth?.role ?? 'owner';
  const workspaceLabel = auth?.required
    ? `${resolvedWorkspaceName} (${resolvedRole})`
    : 'Personal workspace (owner)';
  const agentLabel =
    agentActivity.status === 'creating'
      ? `Creating (${agentActivity.agentName ?? 'MCP Agent'})`
      : agentActivity.status === 'ready'
        ? `Connected (${agentActivity.agentName ?? 'MCP Agent'})`
        : 'No agent connected';

  const handleSubmitName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isGuest) {
      return;
    }
    setSavingName(true);
    setNameError(null);
    setNameSaved(false);
    try {
      await onSaveDisplayName(nameInput);
      setNameSaved(true);
    } catch (err) {
      setNameError(err instanceof Error ? err.message : 'Failed to update display name.');
    } finally {
      setSavingName(false);
    }
  };

  return (
    <div
      data-testid="preferences-modal"
      data-state={presence.state}
      role="dialog"
      aria-modal="true"
      aria-labelledby="preferences-modal-title"
      className="oc-backdrop fixed inset-0 z-[85] flex items-center justify-center backdrop-blur-[5px] p-3.5"
      style={{ background: 'var(--oc-veil)' }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && presence.state === 'open') {
          onClose();
        }
      }}
    >
      <div
        data-testid={tab === 'tokens' ? 'workspace-access-tokens-modal' : undefined}
        data-state={presence.state}
        className="oc-prefs-dialog oc-modal-surface flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 shrink-0">
          <h2
            id="preferences-modal-title"
            className="text-[23px] max-[400px]:text-[19px] font-bold tracking-[-0.8px] m-0"
          >
            {tab === 'tokens' ? 'Workspace settings' : 'Settings'}
          </h2>
          <button
            type="button"
            data-testid="preferences-close-btn"
            aria-label="Close preferences"
            onClick={onClose}
            className="w-[38px] h-[38px] rounded-full inline-flex items-center justify-center cursor-pointer hover:bg-[var(--oc-active)] transition-colors"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Segmented Pill Tab Bar */}
        <div role="tablist" aria-label="Settings sections" className="oc-prefs-tabs my-5 shrink-0">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'appearance'}
            data-testid="prefs-tab-appearance"
            onClick={() => onChangeTab('appearance')}
          >
            Appearance
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'account'}
            data-testid="prefs-tab-account"
            onClick={() => onChangeTab('account')}
          >
            Account
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'tokens'}
            data-testid="prefs-tab-tokens"
            onClick={() => onChangeTab('tokens')}
          >
            Access tokens
          </button>
        </div>

        {/* Scrollable Tab Body */}
        <div className="overflow-y-auto flex-1 min-h-0 pr-0.5">
          {tab === 'appearance' && (
            <div>
              <h3 className="text-[14px] font-semibold m-0 mb-3">Theme</h3>
              <div role="group" aria-label="Theme preference" className="oc-themes-grid mb-5">
                {(['light', 'dark', 'system'] as const).map((pref) => {
                  const active = themePref === pref;
                  const label = pref === 'light' ? 'Light' : pref === 'dark' ? 'Dark' : 'System';
                  return (
                    <button
                      key={pref}
                      type="button"
                      data-testid={`theme-option-${pref}`}
                      aria-pressed={active}
                      onClick={() => onSelectTheme(pref)}
                      className="oc-theme-card"
                    >
                      <ThemePreviewThumb mode={pref} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <label
                className="flex items-center justify-between gap-4 py-[18px] text-[14px] font-semibold cursor-pointer"
                style={{ borderTop: '1px solid var(--oc-line)' }}
              >
                <span className="min-w-0">
                  <span>Cloud motion</span>
                  <small
                    className="block text-[12px] font-medium mt-1 leading-[1.5]"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Let clouds drift and respond to your cursor.
                  </small>
                </span>
                <input
                  type="checkbox"
                  data-testid="pref-cloud-motion"
                  aria-label="Cloud motion"
                  disabled={effectiveReduceMotion}
                  checked={!effectiveReduceMotion && cloudMotion}
                  onChange={(e) => onChangeCloudMotion(e.target.checked)}
                  className="oc-switch"
                />
              </label>

              <label
                className="flex items-center justify-between gap-4 py-[18px] text-[14px] font-semibold cursor-pointer"
                style={{ borderTop: '1px solid var(--oc-line)' }}
              >
                <span className="min-w-0">
                  <span>Reduce motion</span>
                  <small
                    className="block text-[12px] font-medium mt-1 leading-[1.5]"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Pause clouds and skip transitions.
                  </small>
                </span>
                <input
                  type="checkbox"
                  data-testid="pref-reduce-motion"
                  aria-label="Reduce motion"
                  checked={reduceMotion}
                  onChange={(e) => onChangeReduceMotion(e.target.checked)}
                  className="oc-switch"
                />
              </label>

              <div className="flex justify-end mt-3.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-6 rounded-full text-[13px] font-semibold cursor-pointer transition-opacity hover:opacity-95"
                  style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
                >
                  Done
                </button>
              </div>
            </div>
          )}

          {tab === 'account' && (
            <form onSubmit={(e) => void handleSubmitName(e)}>
              <div className="flex items-center gap-4 my-2 mb-6">
                <span
                  data-testid="account-initial-badge"
                  className="w-[58px] h-[58px] rounded-full text-[22px] font-bold inline-flex items-center justify-center shrink-0"
                  style={{ background: 'var(--oc-soft)', color: 'var(--oc-accent)' }}
                >
                  {initial}
                </span>
                <div className="min-w-0">
                  <strong className="block text-[20px] font-bold tracking-[-0.6px] break-words">
                    {previewLabel}
                  </strong>
                  <small className="block text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
                    {auth?.user?.email ?? 'Personal workspace'}
                  </small>
                </div>
              </div>

              <label
                htmlFor="prefs-display-name-input"
                className="block text-[13px] font-semibold mb-2"
              >
                Display name
              </label>
              <input
                id="prefs-display-name-input"
                type="text"
                data-testid="prefs-display-name-input"
                value={nameInput}
                maxLength={28}
                disabled={isGuest || savingName}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  setNameSaved(false);
                }}
                placeholder="Enter display name (1–28 chars)"
                className="w-full rounded-[12px] p-[13px] mb-5 text-[14px] max-sm:text-[16px] outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-[var(--oc-accent)] disabled:opacity-55"
                style={{
                  background: 'var(--oc-bg)',
                  border: '1px solid var(--oc-line)',
                  color: 'var(--oc-text)',
                }}
              />

              {isGuest && (
                <p className="text-[12px] -mt-3 mb-4" style={{ color: 'var(--oc-text-muted)' }}>
                  Sign in to customize your cloud display name.
                </p>
              )}
              {nameError && (
                <p
                  data-testid="prefs-name-error"
                  className="text-[12px] -mt-3 mb-4"
                  style={{ color: 'var(--oc-danger)' }}
                >
                  {nameError}
                </p>
              )}

              <div
                className="flex items-center justify-between gap-4 py-[18px] text-[14px] font-semibold"
                style={{ borderTop: '1px solid var(--oc-line)' }}
              >
                <div>
                  <span>{workspaceLabel}</span>
                  <small
                    className="block text-[12px] font-medium mt-1"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    Current workspace
                  </small>
                </div>
                <span
                  data-testid="prefs-workspace-role"
                  className="text-[13px] font-medium capitalize"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  {resolvedRole}
                </span>
              </div>

              <div
                className="flex items-center justify-between gap-4 py-[18px] text-[14px] font-semibold"
                style={{ borderTop: '1px solid var(--oc-line)' }}
              >
                <div>
                  <span>Connected agent</span>
                  <small
                    className="block text-[12px] font-medium mt-1"
                    style={{ color: 'var(--oc-text-muted)' }}
                  >
                    MCP status
                  </small>
                </div>
                <span
                  data-testid="prefs-agent-status"
                  className="text-[13px] font-medium"
                  style={{ color: 'var(--oc-text-muted)' }}
                >
                  {agentLabel}
                </span>
              </div>

              <div className="flex justify-end gap-2 mt-3.5">
                <button
                  type="submit"
                  data-testid="prefs-save-name-btn"
                  disabled={isGuest || savingName || !nameInput.trim()}
                  className="min-h-[42px] px-6 rounded-full text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
                >
                  {nameSaved ? <Check className="w-3.5 h-3.5" /> : null}
                  <span>{savingName ? 'Saving…' : nameSaved ? 'Saved' : 'Save name'}</span>
                </button>
              </div>
            </form>
          )}

          {tab === 'tokens' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-[14px] font-semibold m-0">Personal access tokens</h3>
                <p className="text-[12px] mt-1 mb-0" style={{ color: 'var(--oc-text-muted)' }}>
                  {resolvedWorkspaceName
                    ? `${resolvedWorkspaceName}: Set up agents in Agent Hub.`
                    : 'Set up agents in Agent Hub.'}
                </p>
              </div>

              {!isCloud ? (
                <p
                  data-testid="local-tokens-cloud-only"
                  className="text-[12.5px] leading-relaxed py-3"
                  style={{
                    color: 'var(--oc-text-muted)',
                    borderTop: '1px solid var(--oc-line)',
                  }}
                >
                  Personal Access Tokens are available in Cloud mode. Local mode MCP connections do
                  not require a bearer token.
                </p>
              ) : resolvedRole === 'viewer' ? (
                <p
                  data-testid="viewer-token-notice"
                  className="text-[12.5px] leading-relaxed py-3"
                  style={{
                    color: 'var(--oc-text-muted)',
                    borderTop: '1px solid var(--oc-line)',
                  }}
                >
                  Viewers can review this workspace. Ask a workspace owner or editor for an MCP
                  token.
                </p>
              ) : (
                <CloudTokensSection
                  isGuest={isGuest}
                  guestMode={guestMode}
                  activeTokens={activeTokens}
                  maxTokens={maxTokens}
                  lifetimeTokensCreated={lifetimeTokensCreated}
                  providers={oauthProviders}
                  onTokenCreated={(token, id) => onTokenCreated?.(token, id)}
                  onTokenRevoked={(id) => onTokenRevoked?.(id)}
                  onTokensChanged={onRefreshAuth}
                />
              )}

              <div className="flex justify-end mt-3.5">
                <button
                  type="button"
                  data-testid="workspace-tokens-close-btn"
                  onClick={onClose}
                  className="min-h-[42px] px-6 rounded-full text-[13px] font-semibold cursor-pointer"
                  style={{ background: 'var(--oc-brand)', color: '#ffffff' }}
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
