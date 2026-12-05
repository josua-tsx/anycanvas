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
      className="w-[340px] shrink-0 flex flex-col h-full"
      style={{ borderLeft: '1px solid var(--oc-hair)', background: 'var(--oc-panel)' }}
    >
      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Plug className="w-4 h-4" style={{ color: 'var(--oc-brand)' }} />
          <h2 className="text-sm font-semibold text-slate-100">Connect Agent</h2>
        </div>
        <button
          type="button"
          aria-label="Close Connect Agent drawer"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-slate-100 rounded cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        <div className="rounded-md border border-slate-800 bg-slate-950/70 p-3 space-y-1">
          <div className="text-[11px] font-medium text-slate-400">Streamable HTTP MCP Endpoint</div>
          <div
            data-testid="connect-agent-mcp-url"
            className="text-xs font-mono text-indigo-300 break-all"
          >
            {configs.mcpUrl}
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950/70 p-1">
            {CLIENT_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex-1 rounded px-2 py-1 text-[11px] font-medium cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="rounded-md border border-slate-800 bg-slate-950 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-200">
                {activeTabInfo.label} config
              </span>
              <button
                type="button"
                aria-label={`Copy ${activeTabInfo.label} config`}
                onClick={() => void handleCopy(activeTab, activeSnippet)}
                className="inline-flex items-center gap-1 rounded bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-100 cursor-pointer"
              >
                {copiedKey === activeTab ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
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
              className="text-[11px] font-mono text-slate-300 whitespace-pre-wrap break-all overflow-x-auto"
            >
              {activeSnippet}
            </pre>
          </div>
        </div>

        <div className="space-y-2 border-t border-slate-800 pt-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-200">Bundled SKILL.md</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleCopy('skill', skillMd)}
                className="inline-flex items-center gap-1 rounded bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-100 cursor-pointer"
              >
                {copiedKey === 'skill' ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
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
                className="inline-flex items-center gap-1 rounded bg-indigo-600 hover:bg-indigo-500 px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Download SKILL.md
              </button>
            </div>
          </div>
          <pre
            data-testid="connect-agent-skill-preview"
            className="max-h-56 overflow-y-auto rounded-md border border-slate-800 bg-slate-950 p-2.5 text-[11px] font-mono text-slate-300 whitespace-pre-wrap"
          >
            {skillMd}
          </pre>
        </div>
      </div>
    </aside>
  );
}
