/**
 * Single source of truth for AnyCanvas's source-first visual-craft and
 * closed-loop MCP workflow (shared by McpServer instructions, stdio bridge, and SKILL.md).
 */
export const OPEN_CANVAS_MCP_INSTRUCTIONS = `AnyCanvas:
1. System: \`boards\`(\`get\`)+\`design_system\`(\`get\`) first: a) chat images: \`board_references\`(\`add\`) BEFORE any screen, then \`extract_design_system\` (or \`get\`: sampled \`palette\`) and \`design_system\`(\`update\`); b) \`scan_codebase\`/\`import_tokens\`; c) \`boards\`(\`update\`, \`decidedArtboardId\`); d) \`list_skills\`+\`apply_skill\` or stay \`neutral\`. Share \`tokensCss\`.
2. Craft: \`:root\` \`var(--*)\`, \`tweakControls\`(\`:root[data-...]\`), bundled/uploaded fonts (no \`Inter\`/\`Roboto\`, purple gradients, lorem ipsum, mini-dots), \`>=1.25x\` scale, WCAG AA, \`alt\`. Apps: \`1280×800\`, \`768×1024\`, \`390×844\` (scrollable); landing pages: full \`height\`. Photos/3D: real images, not CSS/SVG; generate ONE sheet, \`upload_asset\`(\`grid\`) splits it.
3. Edits: Writes default \`includeScreenshot:false\`. Batch via \`create_artboards\`(\`screens[]\`, optional \`pageId\`/\`sectionId\`); pages/sections via \`organize_board\`; clone via \`cloneFromArtboardId\`+\`edits\`; patch via \`get_artboard\`+\`edits\`; \`inspect_artboard\`(\`includeScreenshot:false\`) first. With references: build ONE screen, \`inspect_artboard\`(\`referenceId\`), fix drift, then batch.
4. Handoff: \`board_feedback\`(\`get\`/\`resolve\`, \`artboardTweakStates\`), \`data-flow\`+\`manage_flows\`. Implement: \`export_handoff\`(\`includePreviews:true\`; scope via \`artboardIds\`), follow \`handoffChecklist\`, port HTML/\`@keyframes\`/\`<canvas>\`/\`<svg>\`/scripts+\`assets\`+\`tokensCss\`, verify parity.`;
