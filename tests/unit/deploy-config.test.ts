import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

describe('deploy container and compose configuration (AC-2, AC-4)', () => {
  it('configures Dockerfile HEALTHCHECK with 10s interval, 5s timeout/start-period, and 3 retries', () => {
    const dockerfile = readFileSync(join(REPO_ROOT, 'Dockerfile'), 'utf8');
    expect(dockerfile).toMatch(
      /HEALTHCHECK\s+--interval=10s\s+--timeout=5s\s+--start-period=5s\s+--retries=3\s+\\/,
    );
  });

  it('configures docker-compose.yml with prebuilt image default, parameterized env_file, and backups profile for litestream', () => {
    const compose = readFileSync(join(REPO_ROOT, 'deploy', 'docker-compose.yml'), 'utf8');

    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserts literal Docker Compose interpolation syntax
    expect(compose).toContain('image: ${OPEN_CANVAS_IMAGE:-ghcr.io/josua-tsx/open-canvas:latest}');
    expect(compose).toContain('build: ..');
    expect(compose).toContain('profiles: ["backups"]');

    const envFileMatches = compose.match(/path:\s*\$\{OPEN_CANVAS_ENV_FILE:-\.\.\/\.env\.cloud\}/g);
    expect(envFileMatches).toHaveLength(2);
  });

  it('documents local starter asset store, image override, and COMPOSE_PROFILES=backups in .env.cloud.example', () => {
    const envExample = readFileSync(join(REPO_ROOT, '.env.cloud.example'), 'utf8');

    expect(envExample).toContain('OPEN_CANVAS_ASSET_STORE=local');
    expect(envExample).toContain('COMPOSE_PROFILES=backups');
    expect(envExample).toContain('OPEN_CANVAS_IMAGE=');
  });

  it('keeps every documented OPEN_CANVAS_* var in .env.cloud.example aligned with runtime-config.ts or index.ts', () => {
    const envExample = readFileSync(join(REPO_ROOT, '.env.cloud.example'), 'utf8');
    const runtimeConfigSrc = readFileSync(
      join(REPO_ROOT, 'src', 'server', 'runtime-config.ts'),
      'utf8',
    );
    const serverIndexSrc = readFileSync(join(REPO_ROOT, 'src', 'server', 'index.ts'), 'utf8');

    const deployOnlyVars = new Set([
      'OPEN_CANVAS_DOMAIN',
      'OPEN_CANVAS_IMAGE',
      'OPEN_CANVAS_ENV_FILE',
      'OPEN_CANVAS_MEM_LIMIT',
      'OPEN_CANVAS_NODE_OPTIONS',
      'OPEN_CANVAS_VISION_IMAGE',
      'OPEN_CANVAS_VISION_MAX_CONCURRENCY',
    ]);
    const documentedVars = Array.from(
      envExample.matchAll(/^(?:#\s*)?(OPEN_CANVAS_[A-Z0-9_]+)=/gm),
      (m) => m[1]!,
    ).filter((name) => !deployOnlyVars.has(name));

    expect(documentedVars.length).toBeGreaterThan(0);

    const unknownVars = documentedVars.filter(
      (name) => !runtimeConfigSrc.includes(name) && !serverIndexSrc.includes(name),
    );
    expect(
      unknownVars,
      `Documented env vars in .env.cloud.example are not read in src/server/runtime-config.ts or src/server/index.ts: ${unknownVars.join(', ')}`,
    ).toEqual([]);
  });

  it('configures Dockerfile.vision, hardened open-canvas-vision compose service, and vision env docs (AC-6)', () => {
    const dockerfileVision = readFileSync(join(REPO_ROOT, 'Dockerfile.vision'), 'utf8');
    expect(dockerfileVision).toContain('ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright');
    expect(dockerfileVision).toContain('playwright-core install --with-deps chromium');
    expect(dockerfileVision).toContain('chmod -R a+rX /ms-playwright');
    expect(dockerfileVision).toContain('ENV HOME=/tmp');
    expect(dockerfileVision).toContain('USER node');
    expect(dockerfileVision).toContain('http://127.0.0.1:4322/health');
    expect(dockerfileVision).toContain('CMD ["node", "dist/server/vision/index.js"]');

    const compose = readFileSync(join(REPO_ROOT, 'deploy', 'docker-compose.yml'), 'utf8');
    expect(compose).toContain('open-canvas-vision:');
    expect(compose).toContain(
      `\${OPEN_CANVAS_VISION_IMAGE:-ghcr.io/josua-tsx/open-canvas-vision:latest}`,
    );
    expect(compose).toContain('dockerfile: Dockerfile.vision');
    expect(compose).toContain('profiles: ["vision"]');
    expect(compose).toContain('mem_limit: 1536m');
    expect(compose).toContain('shm_size: 256m');
    expect(compose).toContain('cpus: "1.5"');
    expect(compose).toContain('pids_limit: 256');
    expect(compose).toContain('read_only: true');
    expect(compose).toContain('/tmp:rw,noexec,nosuid,size=256m');
    expect(compose).toContain('no-new-privileges:true');

    const envExample = readFileSync(join(REPO_ROOT, '.env.cloud.example'), 'utf8');
    expect(envExample).toContain('# COMPOSE_PROFILES=vision');
    expect(envExample).toContain('# OPEN_CANVAS_VISION_URL=');
    expect(envExample).toContain('# OPEN_CANVAS_VISION_TOKEN=');
    expect(envExample).toContain('# OPEN_CANVAS_THUMBNAIL_RATE_LIMIT_PER_MIN=60');
  });

  it('configures open-canvas mem_limit, NODE_OPTIONS, and ulimits.nofile with .env.cloud.example docs (AC-9)', () => {
    const compose = readFileSync(join(REPO_ROOT, 'deploy', 'docker-compose.yml'), 'utf8');
    const envExample = readFileSync(join(REPO_ROOT, '.env.cloud.example'), 'utf8');

    // biome-ignore lint/suspicious/noTemplateCurlyInString: asserts literal Docker Compose interpolation syntax
    expect(compose).toContain('mem_limit: ${OPEN_CANVAS_MEM_LIMIT:-1536m}');
    expect(compose).toContain(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: asserts literal Docker Compose interpolation syntax
      'NODE_OPTIONS=${OPEN_CANVAS_NODE_OPTIONS:---max-old-space-size=1024}',
    );
    expect(compose).toMatch(/ulimits:\s*\n\s*nofile:\s*\n\s*soft:\s*65536\s*\n\s*hard:\s*65536/);

    expect(envExample).toContain('OPEN_CANVAS_MEM_LIMIT=1536m');
    expect(envExample).toContain('OPEN_CANVAS_NODE_OPTIONS=--max-old-space-size=1024');
    expect(envExample).toContain('OPEN_CANVAS_TAILWIND_WORKERS=2');
  });
});
