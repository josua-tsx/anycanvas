import { describe, expect, it } from 'vitest';
import { DESIGN_SKILLS, getDesignSkill, isDesignSkillId } from '../../src/shared/design-skills.js';

describe('Design Skills registry (AC-4)', () => {
  it('exposes neutral plus 6 curated skills with fonts, tokens, and rules', () => {
    expect(DESIGN_SKILLS.map((s) => s.id)).toEqual([
      'neutral',
      'apple-hig',
      'precision-saas',
      'editorial-swiss',
      'warm-craft',
      'bold-brutalist',
      'mobile-native',
    ]);

    const neutral = getDesignSkill('neutral');
    expect(neutral?.skillMode).toBe('neutral');
    expect(neutral?.tokensCss).toBe('');
    expect(neutral?.designMd).toBe('');

    for (const skill of DESIGN_SKILLS.filter((s) => s.id !== 'neutral')) {
      expect(skill.skillMode).toBe('curated');
      expect(skill.palettePreview.length).toBeGreaterThanOrEqual(3);
      expect(skill.fontPairing.length).toBeGreaterThan(0);
      expect(skill.tokensCss).toContain(':root');
      expect(skill.designMd.length).toBeGreaterThan(80);
      expect(isDesignSkillId(skill.id)).toBe(true);
    }

    expect(getDesignSkill('unknown')).toBeNull();
    expect(isDesignSkillId('web-app')).toBe(false);
  });
});
