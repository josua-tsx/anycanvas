import { KeyRound, X } from 'lucide-react';
import { useEffect } from 'react';
import type { GuestMode, OAuthProvider, WorkspaceRole } from '../../shared/types.js';
import { CloudTokensSection } from './CloudTokensSection.js';

export interface WorkspaceAccessTokensModalProps {
  open: boolean;
  onClose: () => void;
  cloudAuthEnabled: boolean;
  isGuest?: boolean;
  guestMode?: GuestMode;
  activeTokens?: number;
  maxTokens?: number;
  lifetimeTokensCreated?: number;
  oauthProviders?: OAuthProvider[];
  workspaceName?: string | null;
  workspaceRole?: WorkspaceRole | null;
  onTokenCreated: (token: string, tokenId?: string) => void;
  onTokenRevoked: (tokenId: string) => void;
  onRefreshAuth?: () => Promise<void>;
}

export function WorkspaceAccessTokensModal({
  open,
  onClose,
  cloudAuthEnabled,
  isGuest = false,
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
}: WorkspaceAccessTokensModalProps) {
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

  return (
    <div
      data-testid="workspace-access-tokens-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="workspace-tokens-title"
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
          <div className="flex items-center gap-2 min-w-0">
            <KeyRound className="w-4 h-4 shrink-0" style={{ color: 'var(--oc-accent)' }} />
            <h2 id="workspace-tokens-title" className="text-[15px] font-bold truncate">
              Workspace Access Tokens
            </h2>
          </div>
          <button
            type="button"
            data-testid="workspace-tokens-close-btn"
            aria-label="Close workspace access tokens"
            onClick={onClose}
            className="w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer"
            style={{ color: 'var(--oc-text-muted)' }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3">
          {workspaceName && (
            <div className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
              Workspace: <strong style={{ color: 'var(--oc-text)' }}>{workspaceName}</strong>
            </div>
          )}
          {!cloudAuthEnabled ? (
            <p
              data-testid="local-tokens-cloud-only"
              className="text-[12.5px] leading-relaxed"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Personal Access Tokens are available in Cloud mode. Local mode MCP connections do not
              require a bearer token.
            </p>
          ) : workspaceRole === 'viewer' ? (
            <p
              data-testid="viewer-token-notice"
              className="text-[12.5px] leading-relaxed"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Viewers can review this workspace. Ask a workspace owner or editor for an MCP token.
            </p>
          ) : (
            <CloudTokensSection
              isGuest={isGuest}
              guestMode={guestMode}
              activeTokens={activeTokens}
              maxTokens={maxTokens}
              lifetimeTokensCreated={lifetimeTokensCreated}
              providers={oauthProviders}
              onTokenCreated={onTokenCreated}
              onTokenRevoked={onTokenRevoked}
              onTokensChanged={onRefreshAuth}
            />
          )}
        </div>
      </div>
    </div>
  );
}
