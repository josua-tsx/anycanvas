import { Check, ClipboardCopy, Download, Plug, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildAgentConfigs, buildOpenCanvasSkillMd } from '../lib/agent-snippets.js';

export interface ConnectAgentDrawerProps {
  serverOrigin: string;
  onClose: () => void;
}

type ClientTab = 'antigravity' | 'cursor' | 'claudeCode' | 'stdio';

const CLIENT_TABS: Array<{ id: ClientTab; label: string }> = [
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'claudeCode', label: 'Claude Code' },
  { id: 'stdio', label: 'Generic stdio' },
];

export function ConnectAgentDrawer({ serverOrigin, onClose }: ConnectAgentDrawerProps) {
  const configs = useMemo(() => buildAgentConfigs(serverOrigin), [serverOrigin]);
  const skillMd = useMemo(() => buildOpenCanvasSkillMd(configs.mcpUrl), [configs.mcpUrl]);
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

  return (
    <aside
      data-testid="connect-agent-drawer"
      className="w-[316px] shrink-0 flex flex-col h-full relative z-20"
      style={{ color: 'var(--oc-text)' }}
    >
      <div
        className="px-3.5 py-2.5 flex items-center justify-between"
        style={{ borderBottom: '1px solid var(--oc-border)' }}
      >
        <div className="flex items-center gap-2">
          <Plug className="w-4 h-4" style={{ color: 'var(--oc-brand)' }} />
          <h2 className="text-[13px] font-semibold">Connect Agent</h2>
        </div>
        <button
          type="button"
          aria-label="Close Connect Agent drawer"
          onClick={onClose}
          className="p-1 rounded cursor-pointer hover:bg-white/5"
          style={{ color: 'var(--oc-text-muted)' }}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-5">
        <div
          className="rounded-lg border p-3 space-y-1"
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

          <div
            className="rounded-lg border p-3 space-y-2"
            style={{ background: 'var(--oc-surface)', borderColor: 'var(--oc-border)' }}
          >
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
              style={{ color: 'var(--oc-text-muted)' }}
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
    </aside>
  );
}
