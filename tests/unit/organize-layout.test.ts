import { describe, expect, it } from 'vitest';
import {
  computeOrganizeLayout,
  normalizeSectionTitle,
  ORGANIZE_ARTBOARD_GAP_PX,
  ORGANIZE_SECTION_GAP_PX,
  ORGANIZE_SECTION_PADDING_PX,
  type OrganizeLayoutBox,
} from '../../src/server/organize-layout.js';
import { isArtboardInSection } from '../../src/shared/section-geometry.js';
import { MIN_SECTION_HEIGHT, MIN_SECTION_WIDTH } from '../../src/shared/types.js';

function rectsOverlap(a: OrganizeLayoutBox, b: OrganizeLayoutBox): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

describe('organize-layout (AC-6)', () => {
  it('normalizes section titles by trimming, collapsing spaces, and lowercasing', () => {
    expect(normalizeSectionTitle('  Onboarding   Flow  ')).toBe('onboarding flow');
    expect(normalizeSectionTitle('AUTH')).toBe('auth');
    expect(normalizeSectionTitle('auth')).toBe('auth');
  });

  it('packs section groups into deterministic non-overlapping rows with 64px artboard gap, 48px padding, and 80px inter-section gap', () => {
    expect(ORGANIZE_ARTBOARD_GAP_PX).toBe(64);
    expect(ORGANIZE_SECTION_PADDING_PX).toBe(48);
    expect(ORGANIZE_SECTION_GAP_PX).toBe(80);

    const layout = computeOrganizeLayout({
      sections: [
        {
          title: 'Onboarding',
          artboards: [
            { id: 'a1', width: 390, height: 844 },
            { id: 'a2', width: 390, height: 920 },
          ],
        },
        {
          title: 'Dashboard',
          artboards: [
            { id: 'a3', width: 1280, height: 800 },
            { id: 'a4', width: 768, height: 1024 },
          ],
        },
      ],
      unlistedArtboards: [],
      unlistedSections: [],
    });

    expect(layout.sections).toHaveLength(2);
    expect(layout.artboards).toHaveLength(4);

    const [sec1, sec2] = layout.sections;
    expect(sec1).toMatchObject({
      title: 'Onboarding',
      x: 0,
      y: 0,
      width: 48 + 390 + 64 + 390 + 48,
      height: 48 + 920 + 48,
    });
    expect(sec2).toMatchObject({
      title: 'Dashboard',
      x: 0,
      y: sec1!.height + 80,
      width: 48 + 1280 + 64 + 768 + 48,
      height: 48 + 1024 + 48,
    });

    const a1 = layout.artboards.find((a) => a.id === 'a1')!;
    const a2 = layout.artboards.find((a) => a.id === 'a2')!;
    const a3 = layout.artboards.find((a) => a.id === 'a3')!;
    const a4 = layout.artboards.find((a) => a.id === 'a4')!;

    expect(a1).toMatchObject({ x: 48, y: 48 });
    expect(a2).toMatchObject({ x: 48 + 390 + 64, y: 48 });
    expect(a3).toMatchObject({ x: 48, y: sec2!.y + 48 });
    expect(a4).toMatchObject({ x: 48 + 1280 + 64, y: sec2!.y + 48 });

    // Every artboard is contained inside its target section and zero rects overlap
    expect(isArtboardInSection(a1, sec1!)).toBe(true);
    expect(isArtboardInSection(a2, sec1!)).toBe(true);
    expect(isArtboardInSection(a3, sec2!)).toBe(true);
    expect(isArtboardInSection(a4, sec2!)).toBe(true);
    expect(rectsOverlap(sec1!, sec2!)).toBe(false);
    expect(rectsOverlap(a1, a2)).toBe(false);
    expect(rectsOverlap(a3, a4)).toBe(false);
  });

  it('starts 80px below any unlisted artboards and unlisted sections already on the target page', () => {
    const unlistedArtboards: OrganizeLayoutBox[] = [
      { x: 0, y: 100, width: 1280, height: 800 }, // bottom = 900
    ];
    const unlistedSections: OrganizeLayoutBox[] = [
      { x: 500, y: 200, width: 600, height: 1050 }, // bottom = 1250
    ];

    const layout = computeOrganizeLayout({
      sections: [
        {
          title: 'Settings',
          artboards: [{ id: 's1', width: 390, height: 844 }],
        },
      ],
      unlistedArtboards,
      unlistedSections,
    });

    const [sec] = layout.sections;
    expect(sec!.y).toBe(1250 + 80);
    expect(sec!.x).toBe(0);
    for (const u of [...unlistedArtboards, ...unlistedSections]) {
      expect(rectsOverlap(sec!, u)).toBe(false);
    }
  });

  it('clamps tiny screens to MIN_SECTION_WIDTH x MIN_SECTION_HEIGHT and stays idempotent across repeated runs', () => {
    const input = {
      sections: [
        {
          title: 'Micro',
          artboards: [{ id: 'm1', width: 100, height: 80 }],
        },
      ],
      unlistedArtboards: [{ x: 0, y: 0, width: 300, height: 200 }],
      unlistedSections: [],
    };

    const run1 = computeOrganizeLayout(input);
    const run2 = computeOrganizeLayout(input);

    expect(run1).toEqual(run2);
    expect(run1.sections[0]!.width).toBe(MIN_SECTION_WIDTH);
    expect(run1.sections[0]!.height).toBe(MIN_SECTION_HEIGHT);
    expect(run1.sections[0]!.y).toBe(200 + 80);
    expect(isArtboardInSection(run1.artboards[0]!, run1.sections[0]!)).toBe(true);
  });
});
