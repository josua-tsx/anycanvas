export interface DesignSystemGuidelinesTabProps {
  designMd: string;
  onDesignMdChange: (value: string) => void;
  savedDesignMd?: string;
  saving?: boolean;
  readOnly?: boolean;
  onSaveGuidelines?: () => void;
}

export function DesignSystemGuidelinesTab({
  designMd,
  onDesignMdChange,
  savedDesignMd = '',
  saving = false,
  readOnly = false,
  onSaveGuidelines,
}: DesignSystemGuidelinesTabProps) {
  const isDirty = designMd !== savedDesignMd;

  return (
    <div data-testid="ds-panel-guidelines" className="space-y-3">
      <div>
        <h2 className="text-[15px] font-semibold">Guidelines</h2>
        <p className="text-[12px] mt-0.5" style={{ color: 'var(--oc-text-muted)' }}>
          DESIGN.md tells agents how to use these styles.
        </p>
      </div>

      <div className="space-y-1.5">
        <label className="block text-xs font-medium" htmlFor="board-design-md">
          Board instructions
        </label>
        <textarea
          id="board-design-md"
          data-testid="ds-guidelines-textarea"
          rows={14}
          disabled={readOnly}
          value={designMd}
          onChange={(e) => onDesignMdChange(e.target.value)}
          placeholder="# Design System guidelines..."
          className="w-full rounded-xl border p-3 text-xs font-mono outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--oc-brand)] disabled:opacity-60"
          style={{
            background: 'var(--oc-surface)',
            borderColor: 'var(--oc-border)',
            color: 'var(--oc-text)',
          }}
        />
      </div>

      {onSaveGuidelines && !readOnly && (
        <button
          type="button"
          data-testid="ds-save-guidelines-btn"
          disabled={!isDirty || saving}
          onClick={onSaveGuidelines}
          className="oc-sky-cta w-full h-9 rounded-full text-[12.5px] font-semibold cursor-pointer disabled:opacity-40"
        >
          {saving ? 'Saving guidelines...' : 'Save guidelines'}
        </button>
      )}
    </div>
  );
}
