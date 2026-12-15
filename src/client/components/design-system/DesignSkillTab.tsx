import type { DesignSkill, DesignSkillId, DesignSystemApplyMode } from '../../../shared/types.js';

export interface DesignSkillTabProps {
  skills: readonly DesignSkill[];
  boardSkillId: DesignSkillId;
  draftSkillId: DesignSkillId;
  applyMode: DesignSystemApplyMode;
  readOnly: boolean;
  onApplyModeChange: (mode: DesignSystemApplyMode) => void;
  onSelectNeutral: () => void;
  onSelectCurated: (skill: DesignSkill) => void;
}

export function DesignSkillTab({
  skills,
  boardSkillId,
  draftSkillId,
  applyMode,
  readOnly,
  onApplyModeChange,
  onSelectNeutral,
  onSelectCurated,
}: DesignSkillTabProps) {
  const neutral = skills.find((skill) => skill.id === 'neutral');
  const curated = skills.filter((skill) => skill.id !== 'neutral');
  const selectedId = draftSkillId;

  return (
    <div data-testid="ds-skill-tab" className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="text-[13.5px] font-semibold">Design Skill</h3>
          <p className="text-[12px]" style={{ color: 'var(--oc-text-muted)' }}>
            Neutral keeps your tokens. Curated skills stage Merge or Replace into Tokens & DESIGN.md
            until you Save.
          </p>
        </div>
        <div
          className="inline-flex items-center p-0.5 rounded-lg border"
          style={{ borderColor: 'var(--oc-border)', background: 'var(--oc-surface)' }}
        >
          {(['merge', 'replace'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              data-testid={`ds-apply-mode-${mode}`}
              disabled={readOnly}
              onClick={() => onApplyModeChange(mode)}
              className="px-2.5 py-1 rounded-md text-[11.5px] font-medium capitalize cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              style={{
                background: applyMode === mode ? 'var(--oc-surface-2)' : 'transparent',
                color: applyMode === mode ? 'var(--oc-text)' : 'var(--oc-text-muted)',
              }}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {neutral && (
        <button
          type="button"
          data-testid="ds-skill-neutral"
          aria-pressed={selectedId === 'neutral'}
          disabled={readOnly && boardSkillId !== 'neutral'}
          onClick={() => onSelectNeutral()}
          className="w-full text-left p-3 rounded-xl border cursor-pointer transition-colors disabled:cursor-not-allowed"
          style={{
            background: selectedId === 'neutral' ? 'var(--oc-surface-2)' : 'var(--oc-surface)',
            borderColor: selectedId === 'neutral' ? 'var(--oc-accent)' : 'var(--oc-border)',
          }}
        >
          <SkillCardBody skill={neutral} />
        </button>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {curated.map((skill) => {
          const selected = selectedId === skill.id;
          return (
            <button
              key={skill.id}
              type="button"
              data-testid={`ds-skill-${skill.id}`}
              aria-pressed={selected}
              disabled={readOnly}
              onClick={() => onSelectCurated(skill)}
              className="text-left p-3 rounded-xl border cursor-pointer transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              style={{
                background: selected ? 'var(--oc-surface-2)' : 'var(--oc-surface)',
                borderColor: selected ? 'var(--oc-accent)' : 'var(--oc-border)',
              }}
            >
              <SkillCardBody skill={skill} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SkillCardBody({ skill }: { skill: DesignSkill }) {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold">{skill.name}</span>
        <span className="text-[10.5px] font-medium" style={{ color: 'var(--oc-text-subtle)' }}>
          {skill.fontPairing}
        </span>
      </div>
      <div className="flex items-center gap-1 mt-2" aria-hidden="true">
        {skill.palettePreview.map((hex) => (
          <span
            key={hex}
            className="h-3 w-5 rounded-sm border"
            style={{ background: hex, borderColor: 'var(--oc-border)' }}
          />
        ))}
      </div>
      <p className="text-[11.5px] mt-1.5" style={{ color: 'var(--oc-text-muted)' }}>
        {skill.summary}
      </p>
    </>
  );
}
