/**
 * Single source of truth for Open Canvas's source-first visual-craft and
 * closed-loop MCP workflow (shared by McpServer instructions, stdio bridge, and SKILL.md).
 */
export const OPEN_CANVAS_MCP_INSTRUCTIONS = `Open Canvas:
1. System: Call \`design_system\`(\`get\`) first: a) \`scan_codebase\`/\`import_tokens\`; b) \`board_references\`(\`list\`+\`get\`)+\`extract_design_system\`+\`update\`; c) \`decidedArtboardId\`(\`update_board\`); d) \`list_presets\`+\`apply_preset\`(\`web-app\`,\`mobile-app\`,\`landing-page\`,\`slide-deck\`).
2. Craft: \`:root\` \`var(--*)\`, \`tweakControls\`(\`:root[data-...]\`), bundled/uploaded fonts (no \`Inter\`/\`Roboto\`, purple gradients, lorem ipsum, decorative mini-dots), \`>=1.25x\` scale, WCAG AA, \`alt\`.
3. Edits: \`create_artboard\`/\`update_artboard\` default \`includeScreenshot:false\`. Slice \`get_artboard\`, patch \`edits\`, check \`inspect_artboard\`/\`compare_with_reference\`.
4. Flows/Feedback: \`get_board_feedback\`(\`artboardTweakStates\`), \`resolve_feedback\`, \`data-flow\`+\`manage_flows\`+\`update_board\`, \`export_handoff\`.`;
