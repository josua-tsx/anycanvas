/**
 * Single source of truth for Open Canvas's source-first visual-craft and
 * closed-loop MCP workflow (shared by McpServer instructions, stdio bridge, and SKILL.md).
 */
export const OPEN_CANVAS_MCP_INSTRUCTIONS = `Open Canvas:
1. System: \`design_system\`(\`get\`) first: a) \`scan_codebase\`/\`import_tokens\`; b) \`board_references\`(\`list\`+\`get\`)+\`extract_design_system\`+\`update\`; c) \`decidedArtboardId\`(\`update_board\`); d) \`list_presets\`+\`apply_preset\`(\`web-app\`,etc). Share \`tokensCss\`. Group specs: \`update_board\`(\`section\`)+\`create_artboard\`(\`sectionId\`).
2. Craft: \`:root\` \`var(--*)\`, \`tweakControls\`(\`:root[data-...]\`), local/uploaded fonts (no \`Inter\`/\`Roboto\`, purple gradients, lorem ipsum, mini-dots), \`>=1.25x\` scale, WCAG AA, \`alt\`; \`board_references\`(\`upload_asset\`) for images.
3. Edits: Writes default \`includeScreenshot:false\`. Clone via \`cloneFromArtboardId\`+\`edits\`; patch via \`get_artboard\`+\`edits\`; \`inspect_artboard\`(\`includeScreenshot:false\`) before screenshot/\`compare_with_reference\`.
4. Handoff: \`get_board_feedback\`(\`artboardTweakStates\`), \`resolve_feedback\`, \`data-flow\`+\`manage_flows\`. Implement Handoff: \`export_handoff\`(\`includePreviews:true\`), inspect \`decided\` screens, copy \`assets\`, apply \`tokensCss\`.`;
