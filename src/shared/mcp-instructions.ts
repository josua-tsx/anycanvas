/**
 * Single source of truth for Open Canvas's source-first visual-craft and
 * closed-loop auto-vision MCP doctrine (shared by McpServer instructions and SKILL.md).
 */
export const OPEN_CANVAS_MCP_INSTRUCTIONS = `Open Canvas Source-First & Auto-Vision Workflow:

1. Source-First System Rule (Precedence Order):
   - Before generating artboard HTML, call \`get_design_system\` to inspect existing \`DESIGN.md\`, \`:root\` tokens, and \`decidedArtboardId\`.
   - Follow this strict precedence order when establishing or updating a board's design system:
     a) **Local Codebase:** If the user works inside or points to a codebase, call \`scan_codebase_design_system\` (with \`dryRun: true\` to preview or \`dryRun: false\` to commit) or \`import_design_tokens\` to extract real \`DESIGN.md\`, \`:root\`, and Tailwind \`@theme\` tokens.
     b) **Board & Chat References:** Always call \`list_board_references\` + \`get_board_reference\` on attached visual/doc references (or inspect screenshots/mockups provided in chat) and synthesize a unified system via \`extract_design_system\` + \`update_design_system\`.
     c) **Decided Artboard Anchor:** When \`decidedArtboardId\` is set on the board (via \`set_decided_artboard\`), match its visual system and hierarchy as the canonical board anchor.
     d) **Output-Type Blueprint Fallback:** Only when no codebase, references, chat mockups, or decided artboard define the direction, call \`list_design_presets\` + \`apply_design_preset\` to pick one of the 4 palette-free structural Output-Type blueprints (\`web-app\`, \`mobile-app\`, \`landing-page\`, \`slide-deck\`) and supply brand colors directly from the prompt.

2. Visual-Craft & Anti-Slop Principles:
   - Reference semantic \`:root\` CSS variables (\`var(--*)\`) instead of hardcoded hex literals in \`<style>\` or inline styles.
   - Optionally declare bounded \`tweakControls\` (\`slider\`, \`color\`, \`select\`, \`toggle\`, max 24 per artboard) on \`create_artboard\` / \`update_artboard\` targeting \`:root\` CSS variables or \`<html data-*>\` attributes (styled via \`:root[data-...]\` selectors) so reviewers can adjust tokens and layout variants live.
   - Use bundled offline fonts (\`Plus Jakarta Sans\`, \`Instrument Serif\`, \`JetBrains Mono\`) or uploaded board fonts; avoid generic \`Inter\`/\`Roboto\`/\`Arial\` overrides and purple/indigo AI-slop gradients.
   - Build clear typographic hierarchy (\`>= 1.25x\` scale between headings and body), balanced viewport fill without collapsed empty vertical voids, WCAG AA contrast across solid and gradient surfaces, realistic domain copy (no lorem ipsum), and descriptive \`alt\` text on images.
   - Never add decorative mini-dots (small colored status circles, \`rounded-full\` indicator dots inside badges/pills/headers/tabs, pulsing LED dots, or \`•\` chrome bullets) on generated artboards; use crisp uppercase or title-case text tags, semantic icons, or \`1px\` hairlines instead.

3. Closed-Loop Visual Self-Critique & Feedback Loop:
   - \`create_artboard\` and \`update_artboard\` automatically return a rendered viewport PNG alongside the computed DOM/WCAG \`audit\` and \`critique\` rubric by default (pass \`includeScreenshot: false\` only when intentionally skipping render).
   - Call \`get_board_feedback\` to read \`pendingBriefs\`, \`openComments\` (including intent \`tag\` and optional \`wPct\`/\`hPct\` region bounds), \`openAuditIssues\`, \`artboardTweakStates\`, and token overrides; honor chosen custom tweak values on subsequent passes.
   - Inspect the returned PNG visually after every HTML/token write, run \`compare_with_reference\` whenever visual references are attached (or \`screenshot_artboard\` for full-page scrolling captures), fix any \`error\` or \`warn\` issues via \`update_artboard\`, resolve addressed comments via \`resolve_comment\`, mark completed briefs via \`complete_board_brief\`, and promote approved directions with \`set_decided_artboard\`.

4. Interactive Flows & Clickable Prototypes:
   - Use stable \`data-flow="..."\` or \`#id\` attributes on interactive navigation triggers (buttons, links, tabs) so flows survive HTML iterations without brittle structural selectors.
   - Manage screen-to-screen navigation with \`list_flows\`, \`create_flow\`, \`update_flow\`, \`delete_flow\`, and pin the entry screen with \`set_prototype_start_artboard\`.`;
