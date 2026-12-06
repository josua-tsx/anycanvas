/**
 * Single source of truth for Open Canvas's visual-craft, system-first, and
 * closed-loop auto-vision MCP doctrine (shared by McpServer instructions and SKILL.md).
 */
export const OPEN_CANVAS_MCP_INSTRUCTIONS = `Open Canvas Visual-Craft & Auto-Vision Workflow:

1. Two-Pass System-First Rule:
   - Before generating artboard HTML, call \`get_design_system\` and establish/lock the board's \`DESIGN.md\` and \`:root\` CSS tokens via \`update_design_system\`, \`import_design_tokens\`, or \`apply_design_preset\`. Never design on an empty design system.

2. Reference Priority Over Presets:
   - Always call \`list_board_references\` first and inspect attached visual/doc references with \`get_board_reference\` before choosing a preset.
   - When the user provides screenshots/mockups in chat OR the board has attached references (images, wireframes, PDFs, brand docs), derive your palette, typography, layout density, and component proportions directly from those references and lock them via \`update_design_system\` / \`import_design_tokens\` instead of overriding them with a generic bundled preset. Only fall back to \`list_design_presets\` / \`apply_design_preset\` when neither chat nor board references define the visual direction.

3. Visual-Craft & Anti-Slop Principles:
   - Reference semantic \`:root\` CSS variables (\`var(--*)\`) instead of hardcoded hex literals in \`<style>\` or inline styles.
   - Use bundled offline fonts (\`Plus Jakarta Sans\`, \`Instrument Serif\`, \`JetBrains Mono\`) or uploaded board fonts; avoid generic \`Inter\`/\`Roboto\`/\`Arial\` overrides and purple/indigo AI-slop gradients.
   - Build clear typographic hierarchy (\`>= 1.25x\` scale between headings and body), balanced viewport fill without collapsed empty vertical voids, WCAG AA contrast across solid and gradient surfaces, realistic domain copy (no lorem ipsum), and descriptive \`alt\` text on images.

4. Closed-Loop Visual Self-Critique:
   - \`create_artboard\` and \`update_artboard\` automatically return a rendered viewport PNG alongside the computed DOM/WCAG \`audit\` and \`critique\` rubric by default (pass \`includeScreenshot: false\` only when intentionally skipping render).
   - Inspect the returned PNG visually after every HTML/token write, run \`compare_with_reference\` whenever visual references are attached (or \`screenshot_artboard\` for full-page scrolling captures), and fix any \`error\` or \`warn\` issues via \`update_artboard\` before finishing.`;
