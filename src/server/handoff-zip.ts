import { strToU8, zipSync } from 'fflate';
import type { HandoffArtboard, HandoffPayload } from '../shared/types.js';

export function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : 'untitled';
}

export interface AssignedArtboardFile {
  artboard: HandoffArtboard;
  filename: string;
}

/**
 * Assigns deterministic `<artboard-slug>.html` filenames, appending `-<short-id>`
 * whenever a slug appears more than once (FR-13).
 */
export function assignArtboardFilenames(artboards: HandoffArtboard[]): AssignedArtboardFile[] {
  const used = new Set<string>();
  return artboards.map((artboard) => {
    const baseSlug = slugifyTitle(artboard.title);
    let candidate = `${baseSlug}.html`;
    if (used.has(candidate)) {
      const shortId = artboard.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'dup';
      candidate = `${baseSlug}-${shortId}.html`;
      let counter = 2;
      while (used.has(candidate)) {
        candidate = `${baseSlug}-${shortId}-${counter}.html`;
        counter += 1;
      }
    }
    used.add(candidate);
    return { artboard, filename: candidate };
  });
}

/**
 * Builds the FR-13 `.zip` handoff archive from a `HandoffPayload`.
 */
export function buildHandoffZip(payload: HandoffPayload): Uint8Array {
  const assigned = assignArtboardFilenames(payload.artboards);
  const files: Record<string, Uint8Array> = {
    'DESIGN.md': strToU8(payload.designMd),
    'tokens.css': strToU8(payload.tokensCss),
  };

  for (const { artboard, filename } of assigned) {
    files[filename] = strToU8(artboard.html);
  }

  const manifest = {
    board: payload.board,
    artboards: assigned.map(({ artboard, filename }) => ({
      id: artboard.id,
      title: artboard.title,
      filename,
      tokensCss: artboard.tokensCss,
      tweakControls: artboard.tweakControls,
      source: artboard.source,
      versionNumber: artboard.versionNumber,
    })),
    resolvedComments: payload.resolvedComments,
    flows: payload.flows,
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));

  return zipSync(files);
}
