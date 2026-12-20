import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronRight,
  ClipboardCopy,
  Download,
  KeyRound,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type { AgentActivitySnapshot, WorkspaceRole } from '../../shared/types.js';
import { buildAgentConfigs, buildAnyCanvasSkillMd } from '../lib/agent-snippets.js';
import * as api from '../lib/api.js';

type ClientTab = 'antigravity' | 'grokBuild' | 'claudeCode' | 'codex' | 'stdio';

const CLIENT_OPTIONS: Array<{ id: ClientTab; label: string; instruction: string }> = [
  {
    id: 'grokBuild',
    label: 'Grok Build',
    instruction: 'In Grok Build Settings, open Tools & MCP and add a custom MCP server.',
  },
  {
    id: 'codex',
    label: 'Codex',
    instruction: 'Add AnyCanvas to ~/.codex/config.toml in Codex.',
  },
  {
    id: 'claudeCode',
    label: 'Claude Code',
    instruction: 'Add AnyCanvas as an HTTP MCP server in Claude Code.',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    instruction: 'Open Manage MCP Servers and add AnyCanvas to your MCP configuration.',
  },
  {
    id: 'stdio',
    label: 'Other MCP client',
    instruction: 'Add a Streamable HTTP server in your MCP client settings.',
  },
];

export interface AgentHubSetupStepsProps {
  serverOrigin: string;
  cloudAuthEnabled: boolean;
  createdBearerToken: string | null;
  workspaceRole: WorkspaceRole | null;
  onOpenAccessTokens?: () => void;
  onVerified: (snapshot: AgentActivitySnapshot) => void;
}

export function AgentHubSetupSteps({
  serverOrigin,
  cloudAuthEnabled,
  createdBearerToken,
  workspaceRole,
  onOpenAccessTokens,
  onVerified,
}: AgentHubSetupStepsProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [selectedClient, setSelectedClient] = useState<ClientTab>('grokBuild');
  const [verifying, setVerifying] = useState(false);
  const [verifyFailed, setVerifyFailed] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [fallbackCopyText, setFallbackCopyText] = useState<string | null>(null);
  const verifyingRef = useRef(false);

  const configs = useMemo(
    () =>
      buildAgentConfigs(serverOrigin, {
        requireAuth: cloudAuthEnabled,
        bearerToken: createdBearerToken,
      }),
    [serverOrigin, cloudAuthEnabled, createdBearerToken],
  );
  const skillMd = useMemo(() => buildAnyCanvasSkillMd(configs.mcpUrl), [configs.mcpUrl]);
  const clientInfo = CLIENT_OPTIONS.find((c) => c.id === selectedClient) ?? CLIENT_OPTIONS[0]!;
  const activeSnippet = configs[selectedClient];

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setFallbackCopyText(null);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 2000);
    } catch {
      setFallbackCopyText(text);
    }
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

  const handleVerify = async () => {
    if (verifyingRef.current) {
      return;
    }
    verifyingRef.current = true;
    setVerifying(true);
    setVerifyFailed(null);
    try {
      const snapshot = await api.getAgentActivity();
      const connected =
        snapshot.sessionCount > 0 || snapshot.activeCount > 0 || snapshot.recentEvents.length > 0;
      if (connected) {
        onVerified(snapshot);
      } else {
        setVerifyFailed(
          `${clientInfo.label} did not respond. Check the server address${
            cloudAuthEnabled ? ' and workspace token' : ''
          } in your editor, then retry.`,
        );
      }
    } catch (err) {
      setVerifyFailed(
        err instanceof Error ? err.message : 'Could not reach the server to verify agent activity.',
      );
    } finally {
      verifyingRef.current = false;
      setVerifying(false);
    }
  };

  return (
    <div data-testid="agent-hub-setup-steps" className="space-y-4">
      <div className="text-[11px] font-mono" style={{ color: 'var(--oc-text-subtle)' }}>
        Step {step} of 3
      </div>

      {step === 1 && (
        <div className="space-y-2.5">
          <div>
            <h3 className="text-[14px] font-semibold">Choose your agent</h3>
            <p className="text-[12px] mt-0.5" style={{ color: 'var(--oc-text-muted)' }}>
              Which app will you use with this board?
            </p>
          </div>
          <div className="space-y-1.5">
            {CLIENT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`agent-hub-choose-${opt.id}`}
                onClick={() => {
                  setSelectedClient(opt.id);
                  setVerifyFailed(null);
                  setStep(2);
                }}
                className="w-full rounded-xl border px-3 py-2.5 text-left text-[12.5px] font-medium flex items-center justify-between cursor-pointer hover:bg-white/[0.04]"
                style={{
                  background: 'var(--oc-surface-2)',
                  borderColor: 'var(--oc-border)',
                  color: 'var(--oc-text)',
                }}
              >
                <span>{opt.label}</span>
                <ChevronRight className="w-4 h-4" style={{ color: 'var(--oc-text-muted)' }} />
              </button>
            ))}
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => {
              setVerifyFailed(null);
              setStep(1);
            }}
            className="inline-flex items-center gap-1 text-[11.5px] font-medium cursor-pointer"
            style={{ color: 'var(--oc-accent)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div>
            <h3 className="text-[14px] font-semibold">Connect {clientInfo.label}</h3>
            <p
              className="text-[12px] mt-0.5 leading-relaxed"
              style={{ color: 'var(--oc-text-muted)' }}
            >
              {clientInfo.instruction}
            </p>
          </div>

          <div
            className="rounded-xl border p-2.5 space-y-1"
            style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-medium" style={{ color: 'var(--oc-text-muted)' }}>
                MCP Endpoint
              </span>
              <button
                type="button"
                onClick={() => void handleCopy('url', configs.mcpUrl)}
                className="inline-flex items-center gap-1 text-[10.5px] cursor-pointer"
                style={{ color: 'var(--oc-accent)' }}
              >
                {copiedKey === 'url' ? (
                  <>
                    <Check className="w-3 h-3" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <ClipboardCopy className="w-3 h-3" />
                    <span>Copy URL</span>
                  </>
                )}
              </button>
            </div>
            <code
              data-testid="connect-agent-mcp-url"
              className="block text-[11px] font-mono break-all"
              style={{ color: 'var(--oc-accent)' }}
            >
              {configs.mcpUrl}
            </code>
          </div>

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
            <button
              type="button"
              data-testid="connect-agent-manage-tokens-btn"
              onClick={onOpenAccessTokens}
              className="w-full rounded-xl border px-3 py-2 text-[12px] font-medium inline-flex items-center justify-between cursor-pointer"
              style={{
                background: 'var(--oc-surface-2)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-accent)',
              }}
            >
              <span className="inline-flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" />
                <span>Workspace settings / Access tokens</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}

          <details
            className="oc-disclosure-details rounded-xl border p-2.5 text-[11.5px]"
            style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
          >
            <summary className="font-medium cursor-pointer">Advanced configuration</summary>
            <div className="mt-2 space-y-2">
              <div className="flex justify-end">
                <button
                  type="button"
                  aria-label={`Copy ${clientInfo.label} config`}
                  onClick={() => void handleCopy(selectedClient, activeSnippet)}
                  className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text)' }}
                >
                  {copiedKey === selectedClient ? (
                    <>
                      <Check className="w-3 h-3" style={{ color: 'var(--oc-success)' }} />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-3 h-3" />
                      <span>Copy</span>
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
          </details>

          {fallbackCopyText !== null && (
            <input
              type="text"
              readOnly
              value={fallbackCopyText}
              aria-label="Selectable configuration text"
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-lg border px-2 py-1 text-[11px] font-mono"
              style={{
                background: 'var(--oc-bg)',
                borderColor: 'var(--oc-border)',
                color: 'var(--oc-text)',
              }}
            />
          )}

          <button
            type="button"
            data-testid="agent-hub-setup-continue-btn"
            onClick={() => {
              setVerifyFailed(null);
              setStep(3);
            }}
            className="oc-sky-cta w-full h-9 rounded-full text-[12.5px] font-semibold cursor-pointer"
          >
            Continue
          </button>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => {
              setVerifyFailed(null);
              setStep(2);
            }}
            className="inline-flex items-center gap-1 text-[11.5px] font-medium cursor-pointer"
            style={{ color: 'var(--oc-accent)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div>
            <h3 className="text-[14px] font-semibold">Verify connection</h3>
            <p className="text-[12px] mt-0.5" style={{ color: 'var(--oc-text-muted)' }}>
              Save your configuration and enable AnyCanvas in {clientInfo.label}.
            </p>
          </div>

          {verifyFailed && (
            <div
              data-testid="agent-hub-verify-error"
              role="alert"
              className="rounded-xl border p-3 space-y-1 text-[11.5px]"
              style={{
                background: 'var(--oc-danger-bg)',
                borderColor: 'var(--oc-danger)',
                color: 'var(--oc-danger)',
              }}
            >
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Connection failed</span>
              </div>
              <p>{verifyFailed}</p>
            </div>
          )}

          <button
            type="button"
            data-testid="agent-hub-verify-btn"
            disabled={verifying}
            onClick={() => void handleVerify()}
            className="oc-sky-cta w-full h-9 rounded-full text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
          >
            {verifying ? 'Verifying...' : verifyFailed ? 'Retry verification' : 'Verify connection'}
          </button>

          <details
            className="oc-disclosure-details rounded-xl border p-2.5 text-[11.5px]"
            style={{ background: 'var(--oc-bg)', borderColor: 'var(--oc-border)' }}
          >
            <summary className="font-medium cursor-pointer">Optional agent instructions</summary>
            <div className="mt-2 space-y-2">
              <p className="text-[11px]" style={{ color: 'var(--oc-text-muted)' }}>
                Give your agent the AnyCanvas board workflow.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy('skill', skillMd)}
                  className="flex-1 h-7 rounded-lg border text-[11px] inline-flex items-center justify-center gap-1 cursor-pointer"
                  style={{ borderColor: 'var(--oc-border)', color: 'var(--oc-text)' }}
                >
                  <ClipboardCopy className="w-3 h-3" />
                  <span>{copiedKey === 'skill' ? 'Copied SKILL.md' : 'Copy SKILL.md'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSkill}
                  className="flex-1 h-7 rounded-lg text-[11px] font-medium text-white inline-flex items-center justify-center gap-1 cursor-pointer"
                  style={{ background: 'var(--oc-brand)' }}
                >
                  <Download className="w-3 h-3" />
                  <span>Download SKILL.md</span>
                </button>
              </div>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
