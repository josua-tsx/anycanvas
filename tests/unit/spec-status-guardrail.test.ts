import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const SPECS_DIR = join(REPO_ROOT, 'docs', 'specs');
const DESIGN_MD_PATH = join(REPO_ROOT, 'docs', 'design.md');
const FEATURES_MD_PATH = join(REPO_ROOT, 'docs', 'features.md');

describe('spec-status guardrail', () => {
  it('keeps docs/design.md spec index status in sync with every docs/specs/*/spec.md frontmatter', () => {
    const designMd = readFileSync(DESIGN_MD_PATH, 'utf8');
    const dirs = readdirSync(SPECS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
    expect(dirs.length).toBeGreaterThan(0);

    const mismatches: string[] = [];
    for (const dir of dirs) {
      const specPath = join(SPECS_DIR, dir.name, 'spec.md');
      const content = readFileSync(specPath, 'utf8');
      const statusMatch = /^status:\s*(\S+)/m.exec(content);
      if (!statusMatch) {
        mismatches.push(`docs/specs/${dir.name}/spec.md: missing frontmatter "status:"`);
        continue;
      }
      const expectedStatus = statusMatch[1]!;
      const relSpecLink = `specs/${dir.name}/spec.md`;
      const matchingLine = designMd.split('\n').find((line) => line.includes(relSpecLink));

      if (!matchingLine) {
        if (expectedStatus === 'draft') {
          continue;
        }
        mismatches.push(
          `docs/design.md: missing entry linking "${relSpecLink}" (expected \`status: ${expectedStatus}\`)`,
        );
        continue;
      }

      const designStatusMatch = /status:\s*([a-zA-Z0-9_-]+)/.exec(matchingLine);
      if (!designStatusMatch || designStatusMatch[1] !== expectedStatus) {
        mismatches.push(
          `docs/design.md: "${relSpecLink}" says "status: ${designStatusMatch?.[1] ?? 'none'}", expected "status: ${expectedStatus}"`,
        );
      }
    }

    if (mismatches.length > 0) {
      throw new Error(
        `Spec status mismatch between docs/specs/*/spec.md and docs/design.md:\n  - ${mismatches.join('\n  - ')}`,
      );
    }
  });

  it('keeps docs/features.md linked to every shipped docs/specs/*/spec.md', () => {
    const featuresMd = readFileSync(FEATURES_MD_PATH, 'utf8');
    const dirs = readdirSync(SPECS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
    const missing: string[] = [];

    for (const dir of dirs) {
      const content = readFileSync(join(SPECS_DIR, dir.name, 'spec.md'), 'utf8');
      const statusMatch = /^status:\s*(\S+)/m.exec(content);
      if (statusMatch?.[1] !== 'shipped') {
        continue;
      }
      const relSpecLink = `specs/${dir.name}/spec.md`;
      if (!featuresMd.includes(relSpecLink)) {
        missing.push(relSpecLink);
      }
    }

    if (missing.length > 0) {
      throw new Error(
        `Shipped specs missing from docs/features.md:\n  - ${missing.join('\n  - ')}\nAdd a concise bullet linking each shipped spec in docs/features.md.`,
      );
    }
  });

  it('marks specs as status: shipped once all Build Slices checkboxes are ticked', () => {
    const dirs = readdirSync(SPECS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
    const unshipped: string[] = [];

    for (const dir of dirs) {
      const content = readFileSync(join(SPECS_DIR, dir.name, 'spec.md'), 'utf8');
      const statusMatch = /^status:\s*(\S+)/m.exec(content);
      if (statusMatch?.[1] === 'shipped') {
        continue;
      }
      const slicesIdx = content.indexOf('## Build Slices');
      if (slicesIdx === -1) {
        continue;
      }
      const afterSlices = content.slice(slicesIdx);
      const nextHeading = afterSlices.slice('## Build Slices'.length).search(/\n## /);
      const slicesSection =
        nextHeading === -1
          ? afterSlices
          : afterSlices.slice(0, '## Build Slices'.length + nextHeading);
      const ticked = slicesSection.match(/^- \[x\]/gm)?.length ?? 0;
      const unticked = slicesSection.match(/^- \[ \]/gm)?.length ?? 0;
      if (ticked > 0 && unticked === 0) {
        unshipped.push(
          `docs/specs/${dir.name}/spec.md (status: ${statusMatch?.[1] ?? 'none'}, ${ticked}/${ticked} slices ticked)`,
        );
      }
    }

    if (unshipped.length > 0) {
      throw new Error(
        `Completed specs still not marked status: shipped:\n  - ${unshipped.join('\n  - ')}\nUpdate frontmatter to \`status: shipped\`, sync docs/design.md, and link the spec in docs/features.md.`,
      );
    }
  });
});
