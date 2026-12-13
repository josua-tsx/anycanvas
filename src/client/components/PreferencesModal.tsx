import { Check, Palette, User, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AgentActivitySnapshot } from '../../shared/types.js';
import type { AuthState } from '../hooks/useAuth.js';
import type { PreferencesTab } from '../hooks/usePreferences.js';
import type { UiThemePreference } from '../lib/ui-prefs.js';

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
}: PreferencesModalProps) {
  const isCloud = Boolean(auth?.required);
  const isGuest = auth?.workspace?.kind === 'guest';
  const currentName = isCloud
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

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const initial = (currentName.trim()[0] ?? auth?.user?.email?.[0] ?? 'O').toUpperCase();
  const workspaceLabel = isCloud
    ? `${auth?.workspace?.name ?? 'Workspace'} (${auth?.role ?? 'owner'})`
    : 'Local Studio (owner)';
  const agentLabel =
    agentActivity.status === 'creating'
      ? `Creating (${agentActivity.agentName ?? 'MCP Agent'})`
      : agentActivity.status === 'ready'
        ? `Connected (${agentActivity.agentName ?? 'MCP Agent'})`
        : 'Disconnected';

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
      role="dialog"
      aria-modal="true"
      aria-labelledby="preferences-modal-title"
      className="fixed inset-0 z-[65] flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        style={{
          background: 'var(--oc-surface)',
          border: '1px solid var(--oc-border-strong)',
          color: 'var(--oc-text)',
        }}
      >
        <div
          className="px-5 py-3.5 flex items-center justify-between gap-3 shrink-0"
          style={{ borderBottom: '1px solid var(--oc-border)' }}
        >
          <h2 id="preferences-modal-title" className="text-[15px] font-bold tracking-[-0.015em]">
            Preferences
          </h2>
          <button
            type="button"
            data-testid="preferences-close-btn"
            aria-label="Close preferences"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Preferences sections"
          className="px-5 pt-3 flex items-center gap-2 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'appearance'}
            data-testid="prefs-tab-appearance"
            onClick={() => onChangeTab('appearance')}
            className="h-8 px-3 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            style={{
              background: tab === 'appearance' ? 'var(--oc-surface-2)' : 'transparent',
              color: tab === 'appearance' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              border: tab === 'appearance' ? '1px solid var(--oc-border)' : '1px solid transparent',
            }}
          >
            <Palette className="w-3.5 h-3.5" />
            <span>Appearance</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'account'}
            data-testid="prefs-tab-account"
            onClick={() => onChangeTab('account')}
            className="h-8 px-3 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            style={{
              background: tab === 'account' ? 'var(--oc-surface-2)' : 'transparent',
              color: tab === 'account' ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              border: tab === 'account' ? '1px solid var(--oc-border)' : '1px solid transparent',
            }}
          >
            <User className="w-3.5 h-3.5" />
            <span>Account</span>
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {tab === 'appearance' ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <div className="text-[12.5px] font-semibold">Theme</div>
                <div
                  role="group"
                  aria-label="Theme preference"
                  className="grid grid-cols-3 gap-1.5 p-1 rounded-xl"
                  style={{
                    background: 'var(--oc-surface-2)',
                    border: '1px solid var(--oc-border)',
                  }}
                >
                  {(['light', 'system', 'dark'] as const).map((pref) => {
                    const active = themePref === pref;
                    return (
                      <button
                        key={pref}
                        type="button"
                        data-testid={`theme-option-${pref}`}
                        aria-pressed={active}
                        onClick={() => onSelectTheme(pref)}
                        className="h-8 rounded-lg text-[12px] font-medium capitalize cursor-pointer transition-colors"
                        style={{
                          background: active ? 'var(--oc-surface)' : 'transparent',
                          color: active ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                          boxShadow: active ? 'var(--oc-specular)' : 'none',
                        }}
                      >
                        {pref}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                className="rounded-xl p-3.5 flex items-center justify-between gap-3"
                style={{
                  background: 'var(--oc-surface-2)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold">Cloud motion</div>
                  <div className="text-[11.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                    Gentle atmospheric cloud drift behind the canvas.
                  </div>
                </div>
                <input
                  type="checkbox"
                  data-testid="pref-cloud-motion"
                  aria-label="Cloud motion"
                  disabled={effectiveReduceMotion}
                  checked={!effectiveReduceMotion && cloudMotion}
                  onChange={(e) => onChangeCloudMotion(e.target.checked)}
                  className="w-4 h-4 accent-[var(--oc-brand)] cursor-pointer disabled:opacity-45"
                />
              </div>

              <div
                className="rounded-xl p-3.5 flex items-center justify-between gap-3"
                style={{
                  background: 'var(--oc-surface-2)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold">Reduce motion</div>
                  <div className="text-[11.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                    Stop cloud drift and entrance transitions across the workspace.
                  </div>
                </div>
                <input
                  type="checkbox"
                  data-testid="pref-reduce-motion"
                  aria-label="Reduce motion"
                  checked={reduceMotion}
                  onChange={(e) => onChangeReduceMotion(e.target.checked)}
                  className="w-4 h-4 accent-[var(--oc-brand)] cursor-pointer"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <span
                  data-testid="account-initial-badge"
                  className="w-10 h-10 rounded-full text-[15px] font-bold inline-flex items-center justify-center shrink-0"
                  style={{
                    background: 'var(--oc-brand)',
                    color: '#ffffff',
                  }}
                >
                  {initial}
                </span>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold truncate">{currentName}</div>
                  {auth?.user?.email && (
                    <div
                      className="text-[11.5px] truncate"
                      style={{ color: 'var(--oc-text-muted)' }}
                    >
                      {auth.user.email}
                    </div>
                  )}
                </div>
              </div>

              <form onSubmit={(e) => void handleSubmitName(e)} className="space-y-2">
                <label
                  htmlFor="prefs-display-name-input"
                  className="block text-[12px] font-semibold"
                >
                  Display name
                </label>
                <div className="flex items-center gap-2">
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
                    className="flex-1 min-w-0 h-9 px-3 rounded-lg text-[12.5px] outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] disabled:opacity-55"
                    style={{
                      background: 'var(--oc-surface-2)',
                      border: '1px solid var(--oc-border)',
                      color: 'var(--oc-text)',
                    }}
                  />
                  <button
                    type="submit"
                    data-testid="prefs-save-name-btn"
                    disabled={isGuest || savingName}
                    className="h-9 px-3.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                    style={{
                      background: 'var(--oc-brand)',
                      color: '#ffffff',
                    }}
                  >
                    {nameSaved ? <Check className="w-3.5 h-3.5" /> : null}
                    <span>{savingName ? 'Saving...' : nameSaved ? 'Saved' : 'Save'}</span>
                  </button>
                </div>
                {isGuest && (
                  <p className="text-[11.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                    Sign in to customize your cloud display name.
                  </p>
                )}
                {nameError && (
                  <p
                    data-testid="prefs-name-error"
                    className="text-[11.5px]"
                    style={{ color: 'var(--oc-danger)' }}
                  >
                    {nameError}
                  </p>
                )}
              </form>

              <div
                className="rounded-xl p-3.5 space-y-2 text-[12px]"
                style={{
                  background: 'var(--oc-surface-2)',
                  border: '1px solid var(--oc-border)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--oc-text-muted)' }}>Active workspace</span>
                  <span data-testid="prefs-workspace-role" className="font-medium truncate">
                    {workspaceLabel}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--oc-text-muted)' }}>MCP Agent</span>
                  <span data-testid="prefs-agent-status" className="font-medium truncate">
                    {agentLabel}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
