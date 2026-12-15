import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { auditArtboardStatic } from '../../shared/artboard-audit.js';
import { BUNDLED_FONT_FACES } from '../../shared/bundled-fonts.js';
import { type BoardReference, StoreError } from '../../shared/types.js';
import { CodebaseScanError, scanCodebaseDesignSystem } from '../codebase-scanner.js';
import { captureArtboardScreenshot } from '../quality-service.js';
import { assertCapability, CapabilityDisabledError } from '../runtime-config.js';
import type { ScopedEntityKind } from '../store/canvas-store.js';
import {
  AUTO_SCREENSHOT_TIMEOUT_MS,
  buildMcpVisionContext,
  loadReferencePalette,
  loadReferenceVisualBinary,
  type ResolvedCanvasMcpDeps,
} from './helpers.js';

async function assertPromptEntityInWorkspace(
  deps: ResolvedCanvasMcpDeps,
  kind: ScopedEntityKind,
  entityId: string,
): Promise<void> {
  try {
    await deps.store.assertEntityInWorkspace(kind, entityId, deps.workspaceId);
  } catch (err) {
    if (err instanceof StoreError && err.code === 'NOT_FOUND') {
      const label = kind.charAt(0).toUpperCase() + kind.slice(1);
      throw new McpError(ErrorCode.InvalidParams, `${label} not found: ${entityId}`);
    }
    throw err;
  }
}

export function registerMcpPrompts(server: McpServer, deps: ResolvedCanvasMcpDeps): void {
  const { store, assetStore, screenshotRenderer, getBaseUrl } = deps;

  server.registerPrompt(
    'design_brief',
    {
      description: 'Hydrate board brief.',
      argsSchema: {
        boardId: z.string(),
        goal: z.string().optional(),
        variantCount: z.string().optional(),
      },
    },
    async ({ boardId, goal, variantCount }) => {
      await assertPromptEntityInWorkspace(deps, 'board', boardId);
      const board = await store.getBoard(boardId);
      if (!board) {
        throw new McpError(ErrorCode.InvalidParams, `Board not found: ${boardId}`);
      }
      let parsedVariants = 2;
      if (variantCount !== undefined && variantCount.trim().length > 0) {
        if (!/^[1-6]$/.test(variantCount.trim())) {
          throw new McpError(
            ErrorCode.InvalidParams,
            `variantCount must be an integer string between "1" and "6" (got "${variantCount}")`,
          );
        }
        parsedVariants = Number(variantCount.trim());
      }
      const refs = await store.listBoardReferences(boardId);
      const fonts = await store.listBoardFonts(boardId);
      const boardArtboards = await store.listArtboards(boardId);
      const decidedArtboards = boardArtboards.filter((a) => a.status === 'decided');
      const decidedArtboard =
        (board.decidedArtboardId
          ? boardArtboards.find((a) => a.id === board.decidedArtboardId)
          : null) ??
        decidedArtboards[0] ??
        null;

      const refLines =
        refs.length > 0
          ? refs
              .map(
                (r) =>
                  `- ${r.filename} [id: ${r.id}, role: ${r.role}, kind: ${r.kind}, status: ${r.status}]`,
              )
              .join('\n')
          : '- (none attached)';
      const fontLines =
        fonts.length > 0
          ? fonts.map((f) => `- ${f.family} (${f.weight} ${f.style})`).join('\n')
          : `- Bundled offline fonts: ${[...new Set(BUNDLED_FONT_FACES.map((f) => f.family))].join(', ')}`;

      const promptText = [
        `# Open Canvas Design Brief — ${board.name} (${board.id})`,
        goal
          ? `Goal: ${goal}`
          : 'Goal: Design a high-craft UI mockup aligned to the board design system.',
        `Variant count: ${parsedVariants} contrasting direction(s) via create_artboards.`,
        `Decided artboard ID: ${board.decidedArtboardId ?? decidedArtboard?.id ?? 'none'}`,
        `Decided artboard title: ${decidedArtboard?.title ?? 'none'}`,
        ...(decidedArtboards.length > 1
          ? [`Decided artboards: ${decidedArtboards.map((a) => `${a.title} (${a.id})`).join(', ')}`]
          : []),
        '',
        '## Workflow Contract',
        '1. Source-first grounding: scan any target repo via `design_system` (`scan_codebase`), save chat mockups via `board_references` (`add`) and inspect them (`list` + `get`), and synthesize with `extract_design_system` before considering curated Design Skills (`list_skills` + `apply_skill`) or staying `neutral`.',
        '2. Follow the board DESIGN.md and :root CSS tokens below (no hardcoded hex bypassing tokens, no purple gradients, no Inter/Roboto overrides, no lorem ipsum, include alt text).',
        '3. Push artboards via `create_artboards` (fast static audit), inspect at checkpoints via `inspect_artboard` (or `compare_with_reference` when visual references are attached; build and compare one screen before batching the rest).',
        '4. Self-fix every `error` and craft warning via `update_artboard` (`edits` or `html`) before finishing.',
        ...(decidedArtboard
          ? [
              '',
              '## Decided Artboard Anchor',
              `- Match canonical screen \`${decidedArtboard.title}\` (\`${decidedArtboard.id}\`, ${decidedArtboard.viewportPreset} ${decidedArtboard.width}x${decidedArtboard.height}).`,
            ]
          : []),
        '',
        '## DESIGN.md',
        board.designMd ||
          '(empty — run `design_system` (`scan_codebase` or `apply_skill`) or `extract_design_system` first)',
        '',
        '## Active :root Tokens',
        board.tokensCss || '(empty)',
        '',
        '## Attached References',
        refLines,
        '',
        '## Available Fonts',
        fontLines,
      ].join('\n');

      return {
        messages: [
          {
            role: 'user' as const,
            content: {
              type: 'text' as const,
              text: promptText,
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    'critique_artboard',
    {
      description: 'Critique artboard.',
      argsSchema: {
        artboardId: z.string(),
      },
    },
    async ({ artboardId }) => {
      await assertPromptEntityInWorkspace(deps, 'artboard', artboardId);
      const artboard = await store.getArtboard(artboardId);
      if (!artboard) {
        throw new McpError(ErrorCode.InvalidParams, `Artboard not found: ${artboardId}`);
      }
      const board = await store.getBoard(artboard.boardId);
      const staticAudit = auditArtboardStatic(artboard, board?.tokensCss ?? '', {
        neutralSkill: board?.designSkillId === 'neutral',
      });
      const openComments = await store.listComments(artboard.boardId, {
        artboardId: artboard.id,
        status: 'open',
      });

      const promptText = [
        `# Critique & Refine Artboard — ${artboard.title} (${artboard.id})`,
        `Board: ${board?.name ?? artboard.boardId} (${artboard.boardId})`,
        `Static audit score: ${staticAudit.score}/100 (${staticAudit.issues.length} issue(s))`,
        '',
        '## Static Issues',
        staticAudit.issues.length > 0
          ? staticAudit.issues
              .map(
                (i) =>
                  `- [${i.severity.toUpperCase()} ${i.ruleId}] ${i.message} Hint: ${i.fixHint}`,
              )
              .join('\n')
          : '- None',
        '',
        '## Open Comments',
        openComments.length > 0
          ? openComments.map((c) => `- (${c.selector}): ${c.body} [commentId: ${c.id}]`).join('\n')
          : '- None',
        '',
        'Call `inspect_artboard` on this artboardId to inspect rendered layout and WCAG contrast, fix issues with `update_artboard`, and mark completed pins via `board_feedback` (`resolve`).',
      ].join('\n');

      return {
        messages: [
          {
            role: 'user' as const,
            content: {
              type: 'text' as const,
              text: promptText,
            },
          },
        ],
      };
    },
  );

  server.registerPrompt(
    'compare_with_reference',
    {
      description: 'Compare reference vs artboard.',
      argsSchema: {
        artboardId: z.string(),
        referenceId: z.string().optional(),
      },
    },
    async ({ artboardId, referenceId }) => {
      await assertPromptEntityInWorkspace(deps, 'artboard', artboardId);
      const artboard = await store.getArtboard(artboardId);
      if (!artboard) {
        throw new McpError(ErrorCode.InvalidParams, `Artboard not found: ${artboardId}`);
      }

      const refs = await store.listBoardReferences(artboard.boardId);
      let selectedRef: BoardReference | null = null;
      let selectedBinary: { bytes: Uint8Array; mimeType: string } | null = null;

      if (referenceId !== undefined && referenceId.trim().length > 0) {
        const targetId = referenceId.trim();
        const found = refs.find((r) => r.id === targetId);
        if (!found) {
          throw new McpError(
            ErrorCode.InvalidParams,
            `Reference not found on board ${artboard.boardId}: ${targetId}`,
          );
        }
        if (found.kind === 'doc') {
          throw new McpError(
            ErrorCode.InvalidParams,
            `Reference ${found.id} (${found.filename}) is a text document with no visual preview image`,
          );
        }
        const bin = await loadReferenceVisualBinary(assetStore, found);
        if (!bin) {
          throw new McpError(
            ErrorCode.InvalidParams,
            `Visual asset for reference ${found.id} (${found.filename}) is missing on disk`,
          );
        }
        selectedRef = found;
        selectedBinary = bin;
      } else {
        const orderedCandidates = [
          ...refs.filter((r) => r.kind === 'image' && r.status === 'ready'),
          ...refs.filter((r) => r.kind === 'image' && r.status !== 'ready'),
          ...refs.filter((r) => r.kind === 'pdf' && r.previewAssetKeys.length > 0),
        ];
        for (const candidate of orderedCandidates) {
          const bin = await loadReferenceVisualBinary(assetStore, candidate);
          if (bin) {
            selectedRef = candidate;
            selectedBinary = bin;
            break;
          }
        }
        if (!selectedRef || !selectedBinary) {
          throw new McpError(
            ErrorCode.InvalidParams,
            `Board ${artboard.boardId} has no readable visual reference (image or PDF preview)`,
          );
        }
      }

      const capture = await captureArtboardScreenshot(
        store,
        screenshotRenderer,
        getBaseUrl,
        artboard.id,
        {
          includeScreenshot: true,
          domAudit: true,
          fullPage: false,
          fullRes: false,
          timeoutMs: AUTO_SCREENSHOT_TIMEOUT_MS,
          assetStore,
          visionContext: buildMcpVisionContext(deps),
          visionRateLimiter: deps.rateLimiter,
        },
        undefined,
        deps.runtimeConfig,
      );

      const messages: Array<{
        role: 'user';
        content: { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
      }> = [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `# Compare Artboard With Reference — ${artboard.title} (${artboard.id})`,
              `Target Reference: ${selectedRef.filename} [id: ${selectedRef.id}, role: ${selectedRef.role}, kind: ${selectedRef.kind}]`,
              'Reference image:',
            ].join('\n'),
          },
        },
        {
          role: 'user',
          content: {
            type: 'image',
            data: Buffer.from(selectedBinary.bytes).toString('base64'),
            mimeType: selectedBinary.mimeType,
          },
        },
      ];

      if (capture.imageBytes && capture.mimeType) {
        messages.push(
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Rendered Artboard (${artboard.width}x${artboard.height}, mode: ${capture.report.mode}, audit score: ${capture.report.score}/100):`,
            },
          },
          {
            role: 'user',
            content: {
              type: 'image',
              data: Buffer.from(capture.imageBytes).toString('base64'),
              mimeType: capture.mimeType,
            },
          },
        );
      }

      const issueLines =
        capture.report.issues.length > 0
          ? capture.report.issues
              .map(
                (i) =>
                  `- [${i.severity.toUpperCase()} ${i.ruleId}] ${i.message} (Hint: ${i.fixHint})`,
              )
              .join('\n')
          : '- None';

      messages.push({
        role: 'user',
        content: {
          type: 'text',
          text: [
            '## Visual-Diff Critique Checklist',
            '- **Palette & Surface Match:** Compare background, card surfaces, borders, and accent polarity against the reference image.',
            '- **Typography & Scale:** Compare heading-to-body ratio, font weight contrast, and tracking against the reference.',
            '- **Layout Density & Proportions:** Check alignment, grid rhythm, card padding, and whether any viewport void looks underfilled compared to the reference.',
            '- **Contrast & Accessibility:** Confirm text contrast on every solid and gradient band.',
            ...(capture.report.fallbackReason
              ? [`- **Capture Fallback Note:** ${capture.report.fallbackReason}`]
              : []),
            '',
            `## Current Audit Issues (${capture.report.score}/100, mode: ${capture.report.mode})`,
            issueLines,
            '',
            'Apply targeted visual and token improvements via `update_artboard` until the rendered output matches the reference craft.',
          ].join('\n'),
        },
      });

      return { messages };
    },
  );

  server.registerPrompt(
    'extract_design_system',
    {
      description: 'Extract design system.',
      argsSchema: {
        boardId: z.string(),
        codebasePath: z.string().optional(),
      },
    },
    async ({ boardId, codebasePath }) => {
      await assertPromptEntityInWorkspace(deps, 'board', boardId);
      const board = await store.getBoard(boardId);
      if (!board) {
        throw new McpError(ErrorCode.InvalidParams, `Board not found: ${boardId}`);
      }

      let codebaseScan = null;
      if (codebasePath !== undefined && codebasePath.trim().length > 0) {
        try {
          assertCapability(
            deps.runtimeConfig,
            'localFs',
            'Scanning local codebase via codebasePath',
          );
          codebaseScan = await scanCodebaseDesignSystem(codebasePath.trim());
        } catch (err) {
          if (err instanceof CapabilityDisabledError) {
            throw new McpError(ErrorCode.InvalidParams, `${err.code}: ${err.message}`);
          }
          if (err instanceof CodebaseScanError) {
            throw new McpError(ErrorCode.InvalidParams, err.message);
          }
          throw new McpError(
            ErrorCode.InvalidParams,
            err instanceof Error ? err.message : String(err),
          );
        }
      }

      const refs = await store.listBoardReferences(boardId);
      const messages: Array<{
        role: 'user';
        content: { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
      }> = [];
      const refWarnings: string[] = [];
      const docSummaries: string[] = [];

      const paletteLines: string[] = [];
      for (const ref of refs) {
        if (ref.kind === 'image') {
          const bin = ref.assetKey ? await assetStore.get(ref.assetKey) : null;
          if (!bin) {
            refWarnings.push(
              `- Image reference ${ref.filename} [id: ${ref.id}] blob is unavailable on disk and was skipped.`,
            );
            continue;
          }
          const palette = await loadReferencePalette(assetStore, ref);
          if (palette) {
            paletteLines.push(
              `- ${ref.filename}: ${palette.colors.map((c) => `${c.hex} (${Math.round(c.share * 100)}%)`).join(', ')}${palette.accents.length > 0 ? `; accents ${palette.accents.join(', ')}` : ''}; top ${palette.bands.top}, middle ${palette.bands.middle}, bottom ${palette.bands.bottom}`,
            );
          }
          messages.push(
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Attached Reference Image — ${ref.filename} [id: ${ref.id}, role: ${ref.role}]:`,
              },
            },
            {
              role: 'user',
              content: {
                type: 'image',
                data: Buffer.from(bin.bytes).toString('base64'),
                mimeType: bin.mimeType,
              },
            },
          );
        } else if (ref.kind === 'pdf') {
          let loadedPreview = false;
          const previewLimit = Math.min(2, ref.previewAssetKeys.length);
          for (let i = 0; i < previewLimit; i += 1) {
            const key = ref.previewAssetKeys[i];
            if (!key) {
              continue;
            }
            const bin = await assetStore.get(key);
            if (!bin) {
              continue;
            }
            loadedPreview = true;
            messages.push(
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: `Attached Reference PDF Page ${i + 1} — ${ref.filename} [id: ${ref.id}, role: ${ref.role}]:`,
                },
              },
              {
                role: 'user',
                content: {
                  type: 'image',
                  data: Buffer.from(bin.bytes).toString('base64'),
                  mimeType: bin.mimeType,
                },
              },
            );
          }
          if (!loadedPreview && ref.previewAssetKeys.length > 0) {
            refWarnings.push(
              `- PDF reference ${ref.filename} [id: ${ref.id}] preview image(s) are unavailable on disk.`,
            );
          }
          if (ref.extractedText) {
            docSummaries.push(
              `### PDF Text: ${ref.filename} (${ref.role})\n${ref.extractedText.slice(0, 4000)}`,
            );
          }
        } else if (ref.kind === 'doc' && ref.extractedText) {
          docSummaries.push(
            `### Document: ${ref.filename} (${ref.role})\n${ref.extractedText.slice(0, 4000)}`,
          );
        }
      }

      const decidedArtboards = (await store.listArtboards(boardId)).filter(
        (a) => a.status === 'decided',
      );
      const synthesisPrompt = [
        `# Extract & Lock Design System — ${board.name} (${board.id})`,
        `Current decidedArtboardId: ${board.decidedArtboardId ?? decidedArtboards[0]?.id ?? 'none'}`,
        ...(decidedArtboards.length > 0
          ? [`Decided artboards: ${decidedArtboards.map((a) => `${a.title} (${a.id})`).join(', ')}`]
          : []),
        '',
        '## Current Board State',
        '### DESIGN.md',
        board.designMd || '(empty)',
        '',
        '### :root Tokens',
        board.tokensCss || '(empty)',
        ...(codebaseScan
          ? [
              '',
              `## Scanned Codebase (${codebaseScan.rootPath})`,
              `Detected stack: ${codebaseScan.detectedStack.join(', ') || 'none'}`,
              `Scanned files: ${codebaseScan.scannedFiles.join(', ') || 'none'}`,
              `### Extracted Codebase DESIGN.md\n${codebaseScan.designMd}`,
              `### Extracted Codebase :root Tokens (${codebaseScan.tokenCount})\n${codebaseScan.tokensCss || '(none)'}`,
            ]
          : []),
        ...(docSummaries.length > 0
          ? ['', '## Attached Text & PDF Extracts', ...docSummaries]
          : []),
        ...(paletteLines.length > 0
          ? ['', '## Sampled Reference Palettes (measured pixels)', ...paletteLines]
          : []),
        ...(refWarnings.length > 0 ? ['', '## Reference Warnings', ...refWarnings] : []),
        '',
        '## Synthesis Instructions',
        '1. Start from the sampled palettes (measured, not guessed), then extract exact colors, surface polarity, typography families/scale, spacing rhythm, border radii, and shadow/hairline treatments from the codebase and visual references above.',
        '2. Call `design_system` (`action: "update"`) with a concise, actionable `DESIGN.md` and semantic `:root { ... }` CSS variables before generating artboards.',
        '3. Preserve existing user tokens unless intentionally replacing them.',
      ].join('\n');

      messages.push({
        role: 'user',
        content: {
          type: 'text',
          text: synthesisPrompt,
        },
      });

      return { messages };
    },
  );
}
