import type { Artboard, BoardNote } from '../../shared/types.js';
import type { CanvasSection } from './board-meta.js';

export interface SidebarSectionGroup {
  section: CanvasSection;
  items: Artboard[];
}

export interface FilteredSidebarItems {
  sectionGroups: SidebarSectionGroup[];
  ungrouped: Artboard[];
  notes: BoardNote[];
  forceExpandSectionIds: ReadonlySet<string>;
  totalMatches: number;
}

/**
 * Filters sidebar sections, screens, and notes case-insensitively by title/label.
 * Whitespace-only queries return all items unchanged.
 */
export function filterSidebarItems(
  sectionGroups: readonly SidebarSectionGroup[],
  ungrouped: readonly Artboard[],
  notes: readonly BoardNote[],
  query: string,
): FilteredSidebarItems {
  const q = query.trim().toLowerCase();
  if (!q) {
    return {
      sectionGroups: [...sectionGroups],
      ungrouped: [...ungrouped],
      notes: [...notes],
      forceExpandSectionIds: new Set(),
      totalMatches:
        sectionGroups.reduce((sum, g) => sum + g.items.length, 0) + ungrouped.length + notes.length,
    };
  }

  const forceExpand = new Set<string>();
  const filteredGroups: SidebarSectionGroup[] = [];
  let matches = 0;

  for (const group of sectionGroups) {
    const sectionMatches = group.section.title.toLowerCase().includes(q);
    const items = sectionMatches
      ? [...group.items]
      : group.items.filter((a) => a.title.toLowerCase().includes(q));
    if (sectionMatches || items.length > 0) {
      filteredGroups.push({ section: group.section, items });
      forceExpand.add(group.section.id);
      matches += items.length;
    }
  }

  const filteredUngrouped = ungrouped.filter((a) => a.title.toLowerCase().includes(q));
  const filteredNotes = notes.filter((n) => {
    const label = n.title.trim() || n.body.trim().split('\n')[0] || 'Untitled note';
    return label.toLowerCase().includes(q);
  });
  matches += filteredUngrouped.length + filteredNotes.length;

  return {
    sectionGroups: filteredGroups,
    ungrouped: filteredUngrouped,
    notes: filteredNotes,
    forceExpandSectionIds: forceExpand,
    totalMatches: matches,
  };
}
