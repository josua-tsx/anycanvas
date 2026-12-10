import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const SKILL_PATH = join(REPO_ROOT, '.agents', 'skills', 'deploy-cloud', 'SKILL.md');

describe('deploy-cloud ops skill (AC-5)', () => {
  it('defines valid skill frontmatter and read-only-first diagnostic commands', () => {
    const content = readFileSync(SKILL_PATH, 'utf8');

    expect(content).toMatch(/^---\n[\s\S]*?name:\s*deploy-cloud[\s\S]*?description:\s*.+/);
    expect(content).toContain('/api/health');
    expect(content).toContain('/api/runtime');
    expect(content).toContain('gh run list --workflow deploy.yml');
    expect(content).toContain('gh run view');
    expect(content).toContain('--log-failed');
    expect(content).toContain('logs --tail=100 open-canvas');
  });

  it('requires explicit user confirmation before mutating actions and forbids reading/printing secrets', () => {
    const content = readFileSync(SKILL_PATH, 'utf8');

    expect(content).toContain('gh workflow run deploy.yml');
    expect(content).toContain('image_tag=');
    expect(content).toMatch(/explicit user confirmation|confirm/i);
    expect(content).toContain('.env.cloud');
    expect(content).toMatch(/never read, print/i);
    expect(content).toMatch(/zero LLM API keys in CI/i);
  });
});
