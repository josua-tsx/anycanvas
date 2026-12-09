export interface DesignSystemGuidelinesTabProps {
  designMd: string;
  onDesignMdChange: (value: string) => void;
}

export function DesignSystemGuidelinesTab({
  designMd,
  onDesignMdChange,
}: DesignSystemGuidelinesTabProps) {
  return (
    <div data-testid="ds-panel-guidelines" className="space-y-2">
      <label className="block text-xs font-medium" htmlFor="board-design-md">
        DESIGN.md
      </label>
      <textarea
        id="board-design-md"
        rows={16}
        value={designMd}
        onChange={(e) => onDesignMdChange(e.target.value)}
        placeholder="# Design System guidelines..."
        className="w-full rounded-md border p-2.5 text-xs font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)]"
        style={{
          background: 'var(--oc-surface)',
          borderColor: 'var(--oc-border)',
          color: 'var(--oc-text)',
        }}
      />
    </div>
  );
}
