import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

describe('CI and Deploy GitHub Actions workflows (AC-3)', () => {
  it('aligns ci.yml to Node 24 matching Dockerfile', () => {
    const ci = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ci).toContain('node-version: "24"');
  });

  it('configures deploy.yml with push-only workflow_run gate, pinned head_sha checkouts, split job permissions, and rollback support', () => {
    const deploy = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');

    // Triggers and concurrency
    expect(deploy).toContain('workflow_run:');
    expect(deploy).toContain('workflows: ["CI"]');
    expect(deploy).toContain('branches: [main]');
    expect(deploy).toContain('workflow_dispatch:');
    expect(deploy).toContain('image_tag:');
    expect(deploy).toContain('group: deploy-production');
    expect(deploy).toContain('cancel-in-progress: false');

    // Push-only CI gate and skipped-build rollback condition
    expect(deploy).toContain("github.event.workflow_run.event == 'push'");
    expect(deploy).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(deploy).toContain(
      "needs.build.result == 'skipped' && github.event_name == 'workflow_dispatch' && inputs.image_tag != ''",
    );

    // Pinned head_sha checkout in BOTH build and deploy jobs
    const checkoutRefs = deploy.match(
      /ref:\s*\$\{\{\s*github\.event_name == 'workflow_run' && github\.event\.workflow_run\.head_sha \|\| github\.sha\s*\}\}/g,
    );
    expect(checkoutRefs).toHaveLength(2);

    // Split least-privilege job permissions (no GitHub Environments on Free private repos)
    expect(deploy).not.toContain('environment: production');
    expect(deploy).toMatch(/build:[\s\S]*?packages:\s*write/);
    expect(deploy).toMatch(/deploy:[\s\S]*?packages:\s*read/);

    // Required known_hosts pinning, tar-over-SSH sync, stdin token, and image_tag guard
    expect(deploy).toContain('VPS_SSH_KNOWN_HOSTS');
    expect(deploy).toContain('StrictHostKeyChecking=yes');
    expect(deploy).toContain('tar -cf - deploy | ssh');
    expect(deploy).toContain('printf \'%s\\n\' "$GHCR_TOKEN" | ssh');
    expect(deploy).toContain('^[A-Za-z0-9._-]+$');

    // Vision sidecar image build + paired --vision-image release argument (AC-6)
    expect(deploy).toContain('VISION_IMAGE_NAME: ghcr.io/josua-tsx/open-canvas-vision');
    expect(deploy).toContain('file: Dockerfile.vision');
    expect(deploy).toContain('vision_image_ref');
    expect(deploy).toContain("--vision-image '$TARGET_VISION_IMAGE'");
  });
});
