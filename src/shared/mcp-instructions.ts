/**
 * Single source of truth for Open Canvas's source-first visual-craft and
 * closed-loop MCP workflow (shared by McpServer instructions, stdio bridge, and SKILL.md).
 */
export const OPEN_CANVAS_MCP_INSTRUCTIONS = `Open Canvas:
1. System: \`boards\`(\`get\`)+\`design_system\`(\`get\`) first: a) \`scan_codebase\`/\`import_tokens\`; b) \`board_references\`(\`list\`+\`get\`)+\`extract_design_system\`+\`update\`; c) \`boards\`(\`update\`, \`decidedArtboardId\`); d) \`list_skills\`+\`apply_skill\` or stay \`neutral\`. Share \`tokensCss\`.
2. Craft: \`:root\` \`var(--*)\`, \`tweakControls\`(\`:root[data-...]\`), bundled/uploaded fonts (no \`Inter\`/\`Roboto\`, purple gradients, lorem ipsum, mini-dots), \`>=1.25x\` scale, WCAG AA, \`alt\`; \`board_references\`(\`upload_asset\`) for images.
3. Edits: Writes default \`includeScreenshot:false\`. Batch via \`create_artboards\`(\`screens[]\`); clone via \`cloneFromArtboardId\`+\`edits\`; patch via \`get_artboard\`+\`edits\`; \`inspect_artboard\`(\`includeScreenshot:false\`) before screenshot/\`compare_with_reference\`.
4. Handoff: \`board_feedback\`(\`get\`, \`artboardTweakStates\`), \`board_feedback\`(\`resolve\`), \`data-flow\`+\`manage_flows\`. Implement Handoff: \`export_handoff\`(\`includePreviews:true\`), inspect \`decided\` screens, copy \`assets\`, apply \`tokensCss\`.`;
