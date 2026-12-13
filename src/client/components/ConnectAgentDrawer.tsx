import { Activity, Check, ClipboardCopy, Download, KeyRound, Plug, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AgentActivitySnapshot, WorkspaceRole } from '../../shared/types.js';
import { buildAgentConfigs, buildOpenCanvasSkillMd } from '../lib/agent-snippets.js';

export interface ConnectAgentDrawerProps {
  serverOrigin: string;
  boardId: string | null;
  agentActivity: AgentActivitySnapshot;
  cloudAuthEnabled?: boolean;
  createdBearerToken?: string | null;
  onOpenAccessTokens?: () => void;
  onClose: () => void;
  workspaceRole?: WorkspaceRole | null;
}

type HubTab = 'activity' | 'setup';
type ClientTab = 'antigravity' | 'cursor' | 'claudeCode' | 'stdio';

const CLIENT_TABS: Array<{ id: ClientTab; label: string }> = [
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'claudeCode', label: 'Claude Code' },
  { id: 'stdio', label: 'Generic stdio' },
];

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return `${Math.floor(diffMin / 60)}h ago`;
}

function formatDuration(startedAt: string | null): string {
  if (!startedAt) return '0s';
  const sec = Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${min}m ${rem}s`;
}

export function ConnectAgentDrawer({
  serverOrigin,
  boardId,
  agentActivity,
  cloudAuthEnabled = false,
  createdBearerToken = null,
  onOpenAccessTokens,
  onClose,
  workspaceRole = null,
}: ConnectAgentDrawerProps) {
  const configs = useMemo(
    () =>
      buildAgentConfigs(serverOrigin, {
        requireAuth: cloudAuthEnabled,
        bearerToken: createdBearerToken,
      }),
    [serverOrigin, cloudAuthEnabled, createdBearerToken],
  );
  const skillMd = useMemo(() => buildOpenCanvasSkillMd(configs.mcpUrl), [configs.mcpUrl]);
  const [hubTab, setHubTab] = useState<HubTab>(() =>
    cloudAuthEnabled || (agentActivity.status === 'idle' && agentActivity.recentEvents.length === 0)
      ? 'setup'
      : 'activity',
  );
  const [activeTab, setActiveTab] = useState<ClientTab>('antigravity');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
    }, 2000);
  };

  const handleDownloadSkill = () => {
    const blob = new Blob([skillMd], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'SKILL.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const activeTabInfo = CLIENT_TABS.find((t) => t.id === activeTab)!;
  const activeSnippet = configs[activeTab];
  const isCreating = agentActivity.status === 'creating';
  const isReady = agentActivity.status === 'ready';

  return (
    <aside
      data-testid="connect-agent-drawer"
      className="w-[340px] shrink-0 flex flex-col h-full relative z-20"
      style={{
        background: 'var(--oc-surface)',
        borderLeft: '1px solid var(--oc-border)',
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
            className="oc-font-mono px-2 py-0.5 rounded-full text-[9.5px] font-semibold uppercase tracking-[0.04em] shrink-0"
            style={{
              background: isCreating
                ? 'var(--oc-accent-soft)'
                : isReady
                  ? 'var(--oc-success-bg)'
                  : 'var(--oc-surface-2)',
              color: isCreating
                ? 'var(--oc-accent)'
                : isReady
                  ? 'var(--oc-success)'
                  : 'var(--oc-text-muted)',
            }}
          >
            {isCreating ? 'Creating' : isReady ? 'Ready' : 'Idle'}
          </span>
        </div>
        <button
          type="button"
          aria-label="Close Connect Agent drawer"
          onClick={onClose}
          className="oc-icon-orb !w-7 !h-7"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Quiet Underline Tabs */}
      <div
        className="px-[18px] flex items-center gap-5 shrink-0"
        style={{ borderBottom: '1px solid var(--oc-border)' }}
      >
        <button
          type="button"
          data-testid="agent-hub-tab-activity"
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
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-[18px] space-y-5">
            {/* Sky-Tinted Active Session Card */}
            <div
              data-testid="agent-hub-session-card"
              className="rounded-[16px] border p-4 space-y-2"
              style={{
                background: 'var(--oc-note-sky)',
                borderColor: 'var(--oc-section-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-bold tracking-[-0.01em] truncate">
                  {agentActivity.agentName || 'Antigravity MCP'}
                </span>
                <span
                  className="oc-font-mono text-[10.5px] tabular-nums shrink-0"
                  style={{ color: 'var(--oc-accent)' }}
                >
                  {agentActivity.sessionStartedAt
                    ? formatDuration(agentActivity.sessionStartedAt)
                    : 'Standby'}
                </span>
              </div>

              <div className="text-[12px] leading-snug" style={{ color: 'var(--oc-text-muted)' }}>
                {isCreating && agentActivity.toolName
                  ? `Running ${agentActivity.toolName}`
                  : isReady
                    ? `${agentActivity.sessionCount} active MCP session${agentActivity.sessionCount === 1 ? '' : 's'}`
                    : 'Waiting for MCP client connection'}
              </div>

              <div
                className="pt-2 flex items-center justify-between gap-2 text-[10.5px] oc-font-mono"
                style={{ borderTop: '1px solid var(--oc-border)', color: 'var(--oc-text-subtle)' }}
              >
                <span>Streamable HTTP</span>
                <span>
                  {agentActivity.sessionCount}{' '}
                  {agentActivity.sessionCount === 1 ? 'session' : 'sessions'}
                </span>
              </div>

              {agentActivity.lastError && (
                <div
                  className="rounded-lg px-2.5 py-1.5 text-[11px]"
                  style={{
                    background: 'var(--oc-danger-bg)',
                    color: 'var(--oc-danger)',
                  }}
                >
                  {agentActivity.lastError}
                </div>
              )}
            </div>

            {/* Vertical Hairline Recent MCP Activity Timeline */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span
                  className="text-[10.5px] font-bold uppercase tracking-[0.06em]"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  Recent MCP Activity
                </span>
                <span
                  className="oc-font-mono text-[10.5px] tabular-nums"
                  style={{ color: 'var(--oc-text-subtle)' }}
                >
                  {agentActivity.recentEvents.length}
                </span>
              </div>

              {agentActivity.recentEvents.length === 0 ? (
                <div
                  className="rounded-[16px] border p-4 text-center space-y-1.5"
                  style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
                >
                  <Activity
                    className="w-4 h-4 mx-auto"
                    style={{ color: 'var(--oc-text-subtle)' }}
                  />
                  <div className="text-[12px] font-semibold">No recent MCP tool calls</div>
                  <div className="text-[11.5px]" style={{ color: 'var(--oc-text-muted)' }}>
                    Connect Antigravity, Cursor, or Claude Code via Setup to start designing.
                  </div>
                </div>
              ) : (
                <div
                  data-testid="agent-hub-timeline"
                  className="pl-3.5 space-y-3.5"
                  style={{ borderLeft: '1.5px solid var(--oc-border)' }}
                >
                  {agentActivity.recentEvents.map((ev) => (
                    <div key={ev.id} className="space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="oc-font-mono text-[11.5px] font-semibold truncate"
                          style={{ color: 'var(--oc-accent)' }}
                        >
                          {ev.toolName}
                        </span>
                        <span
                          className="oc-font-mono text-[10px] shrink-0"
                          style={{ color: 'var(--oc-text-subtle)' }}
                        >
                          {formatRelativeTime(ev.finishedAt ?? ev.startedAt)}
                        </span>
                      </div>
                      <div
                        className="text-[11.5px] truncate"
                        style={{
                          color:
                            ev.status === 'error' ? 'var(--oc-danger)' : 'var(--oc-text-muted)',
                        }}
                      >
                        {ev.summary}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Activity Footer Actions */}
          <div
            className="px-[18px] py-3 flex items-center gap-2 shrink-0"
            style={{ borderTop: '1px solid var(--oc-border)' }}
          >
            <button
              type="button"
              disabled={!boardId}
              onClick={() => boardId && void handleCopy('board-id', boardId)}
              className="flex-1 h-9 px-3 rounded-full border text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
              style={{
                background: 'var(--oc-orb)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            >
              {copiedKey === 'board-id' ? (
                <>
                  <Check className="w-3.5 h-3.5" style={{ color: 'var(--oc-success)' }} />
                  <span>Copied ID</span>
                </>
              ) : (
                <>
                  <ClipboardCopy className="w-3.5 h-3.5" />
                  <span>Copy Board ID</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setHubTab('setup')}
              className="oc-sky-cta flex-1 h-9 px-3 rounded-full text-[12px] font-semibold inline-flex items-center justify-center cursor-pointer"
            >
              Connection Setup
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {cloudAuthEnabled && workspaceRole === 'viewer' && (
            <p
              data-testid="viewer-token-notice"
              className="text-[12px] leading-relaxed"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              Viewers can review this workspace. Ask an editor for an MCP token.
            </p>
          )}
          {cloudAuthEnabled && workspaceRole !== 'viewer' && onOpenAccessTokens && (
            <div
              className="rounded-xl border p-3 flex items-center justify-between gap-2"
              style={{ background: 'var(--oc-surface-2)', borderColor: 'var(--oc-border)' }}
            >
              <div className="min-w-0">
                <div className="text-[12px] font-semibold">Workspace access tokens</div>
                <div className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
                  {createdBearerToken
                    ? 'New token ready in snippets below.'
                    : 'Create or revoke MCP tokens.'}
                </div>
              </div>
              <button
                type="button"
                data-testid="connect-agent-manage-tokens-btn"
                onClick={onOpenAccessTokens}
                className="h-8 px-2.5 rounded-lg text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                style={{
                  background: 'var(--oc-brand)',
                  color: '#ffffff',
                }}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Manage access tokens</span>
              </button>
            </div>
          )}
          <div
            className="rounded-xl border p-3 space-y-1"
            style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
          >
            <div className="text-[11px] font-medium" style={{ color: 'var(--oc-text-muted)' }}>
              Streamable HTTP MCP Endpoint
            </div>
            <div
              data-testid="connect-agent-mcp-url"
              className="text-xs font-mono break-all"
              style={{ color: 'var(--oc-accent)' }}
            >
              {configs.mcpUrl}
            </div>
          </div>

          <div className="space-y-2.5">
            <div
              className="flex items-center gap-1 rounded-lg border p-1"
              style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
            >
              {CLIENT_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className="flex-1 rounded px-2 py-1 text-[11px] font-medium cursor-pointer"
                  style={{
                    background: activeTab === tab.id ? 'var(--oc-surface-2)' : 'transparent',
                    color: activeTab === tab.id ? 'var(--oc-text)' : 'var(--oc-text-muted)',
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="oc-surface-dark rounded-xl border p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium">{activeTabInfo.label} config</span>
                <button
                  type="button"
                  aria-label={`Copy ${activeTabInfo.label} config`}
                  onClick={() => void handleCopy(activeTab, activeSnippet)}
                  className="inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] cursor-pointer"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                >
                  {copiedKey === activeTab ? (
                    <>
                      <Check className="w-3 h-3" style={{ color: 'var(--oc-success)' }} />
                      Copied
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-3 h-3" />
                      Copy
                    </>
                  )}
                </button>
              </div>
              <pre
                data-testid="connect-agent-snippet"
                className="text-[11px] font-mono whitespace-pre-wrap break-all overflow-x-auto"
              >
                {activeSnippet}
              </pre>
            </div>
          </div>

          <div className="space-y-2 pt-4" style={{ borderTop: '1px solid var(--oc-border)' }}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">Bundled SKILL.md</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopy('skill', skillMd)}
                  className="inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] cursor-pointer"
                  style={{
                    background: 'var(--oc-surface-2)',
                    borderColor: 'var(--oc-border)',
                    color: 'var(--oc-text)',
                  }}
                >
                  {copiedKey === 'skill' ? (
                    <>
                      <Check className="w-3 h-3" style={{ color: 'var(--oc-success)' }} />
                      Copied SKILL.md
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-3 h-3" />
                      Copy SKILL.md
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSkill}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
                  style={{ background: 'var(--oc-brand)' }}
                >
                  <Download className="w-3 h-3" />
                  Download SKILL.md
                </button>
              </div>
            </div>
            <pre
              data-testid="connect-agent-skill-preview"
              className="max-h-56 overflow-y-auto rounded-lg border p-2.5 text-[11px] font-mono whitespace-pre-wrap"
              style={{
                background: 'var(--oc-surface)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text-muted)',
              }}
            >
              {skillMd}
            </pre>
          </div>
        </div>
      )}
    </aside>
  );
}
