import { strToU8, zipSync } from 'fflate';
import type { HandoffArtboard, HandoffAsset, HandoffPayload } from '../shared/types.js';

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

function rewriteAssetUrlsForZip(text: string, assets: HandoffAsset[]): string {
  let out = text;
  for (const asset of assets) {
    const localTarget = `./assets/${asset.filename}`;
    if (asset.url) {
      out = out.split(asset.url).join(localTarget);
    }
    const relativePath = `/oc-assets/${asset.filename}`;
    if (asset.url !== relativePath) {
      out = out.split(relativePath).join(localTarget);
    }
  }
  return out;
}

function formatNotesMd(payload: HandoffPayload): string {
  if (payload.notes.length === 0) {
    return '# Board Notes\n\n_No board notes._\n';
  }
  const lines = ['# Board Notes', ''];
  for (const note of payload.notes) {
    lines.push(`## ${note.title.trim() || 'Untitled Note'}`);
    if (note.body.trim()) {
      lines.push('', note.body.trim());
    }
    lines.push('');
  }
  return lines.join('\n');
}

function formatHandoffMd(payload: HandoffPayload, assigned: AssignedArtboardFile[]): string {
  const targets = assigned.filter(({ artboard }) => artboard.role === 'target');
  const refs = assigned.filter(({ artboard }) => artboard.role === 'responsive-reference');
  const lines = [
    `# Handoff — ${payload.board.name}`,
    '',
    `- **Scope:** \`${payload.scope.mode}\`${payload.scope.sectionTitle ? ` (${payload.scope.sectionTitle})` : ''} · status \`${payload.scope.status}\`${payload.scope.fallbackToDrafts ? ' (fallback to drafts)' : ''}`,
    `- **Targets:** ${targets.length} · **Responsive References:** ${refs.length}`,
    '',
    '## Target Build Order',
    ...(targets.length === 0
      ? ['_No screens in scope._']
      : targets.map(({ artboard, filename }, idx) => {
          const startTag = artboard.id === payload.board.prototypeStartArtboardId ? ' [Start]' : '';
          const previewNote = artboard.preview?.filename
            ? `, preview: \`${artboard.preview.filename}\``
            : artboard.preview?.reason
              ? `, preview skipped: ${artboard.preview.reason}`
              : '';
          return `${idx + 1}. **${artboard.title}**${startTag} (\`${filename}\`, \`${artboard.viewportPreset}\` ${artboard.width}x${artboard.height}, status: \`${artboard.status}\`, v${artboard.versionNumber} / \`${artboard.versionId}\`${previewNote})`;
        })),
    ...(refs.length > 0
      ? [
          '',
          '## Responsive References',
          ...refs.map(({ artboard, filename }) => {
            const previewNote = artboard.preview?.filename
              ? `, preview: \`${artboard.preview.filename}\``
              : artboard.preview?.reason
                ? `, preview skipped: ${artboard.preview.reason}`
                : '';
            return `- **${artboard.title}** (\`${filename}\`, \`${artboard.viewportPreset}\` ${artboard.width}x${artboard.height}, referenceFor: [${artboard.referenceFor.join(', ')}], v${artboard.versionNumber} / \`${artboard.versionId}\`${previewNote})`;
          }),
        ]
      : []),
    '',
    '## Checklist',
    ...(payload.handoffChecklist.length === 0
      ? ['_No implementation steps (empty scope)._']
      : payload.handoffChecklist.map((item) => `- [ ] ${item}`)),
  ];
  if (payload.warnings.length > 0) {
    lines.push('', '## Warnings', ...payload.warnings.map((w) => `- ${w}`));
  }
  lines.push('');
  return lines.join('\n');
}

export interface BuildHandoffZipExtras {
  assetBytes?: Map<string, Uint8Array>;
  previewImages?: Map<string, { bytes: Uint8Array; mimeType: string } | Uint8Array>;
}

/**
 * Builds the FR-13 `.zip` handoff archive from a `HandoffPayload`.
 */
export function buildHandoffZip(
  payload: HandoffPayload,
  extras: BuildHandoffZipExtras = {},
): Uint8Array {
  const assigned = assignArtboardFilenames(payload.artboards);
  const assets = payload.assets ?? [];
  const files: Record<string, Uint8Array> = {
    'DESIGN.md': strToU8(payload.designMd),
    'tokens.css': strToU8(rewriteAssetUrlsForZip(payload.tokensCss, assets)),
    'NOTES.md': strToU8(formatNotesMd(payload)),
    'HANDOFF.md': strToU8(formatHandoffMd(payload, assigned)),
  };

  for (const { artboard, filename } of assigned) {
    files[filename] = strToU8(rewriteAssetUrlsForZip(artboard.html, assets));
  }

  if (extras.assetBytes) {
    for (const [filename, bytes] of extras.assetBytes) {
      files[`assets/${filename}`] = bytes;
    }
  }

  if (extras.previewImages) {
    for (const [filename, entry] of extras.previewImages) {
      files[filename] = entry instanceof Uint8Array ? entry : entry.bytes;
    }
  }

  const manifest = {
    board: payload.board,
    scope: payload.scope,
    sections: payload.sections,
    notes: payload.notes,
    assets: payload.assets,
    handoffChecklist: payload.handoffChecklist,
    warnings: payload.warnings,
    ...(payload.previews ? { previews: payload.previews } : {}),
    artboards: assigned.map(({ artboard, filename }) => ({
      id: artboard.id,
      title: artboard.title,
      status: artboard.status,
      filename,
      tokensCss: artboard.tokensCss,
      tweakControls: artboard.tweakControls,
      source: artboard.source,
      versionNumber: artboard.versionNumber,
      versionId: artboard.versionId,
      width: artboard.width,
      height: artboard.height,
      viewportPreset: artboard.viewportPreset,
      role: artboard.role,
      referenceFor: artboard.referenceFor,
      ...(artboard.preview ? { preview: artboard.preview } : {}),
    })),
    resolvedComments: payload.resolvedComments,
    flows: payload.flows,
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));

  return zipSync(files);
}
