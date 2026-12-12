import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const SCRIPT_PATH = join(REPO_ROOT, 'deploy', 'deploy-release.sh');

const tempDirs: string[] = [];

function makeSandbox(): {
  root: string;
  binDir: string;
  homeDir: string;
  logFile: string;
  composeFile: string;
  envFile: string;
  stateFile: string;
  lockFile: string;
} {
  const root = mkdtempSync(join(tmpdir(), 'oc-deploy-release-test-'));
  tempDirs.push(root);

  const binDir = join(root, 'bin');
  const homeDir = join(root, 'home');
  const deployDir = join(root, 'deploy');
  mkdirSync(binDir, { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(deployDir, { recursive: true });

  const logFile = join(root, 'commands.log');
  const composeFile = join(deployDir, 'docker-compose.yml');
  const envFile = join(root, '.env.cloud');
  const stateFile = join(root, '.deploy-state');
  const lockFile = join(root, '.deploy.lock');

  writeFileSync(composeFile, 'services: {}\n', 'utf8');
  writeFileSync(
    envFile,
    [
      'OPEN_CANVAS_DOMAIN=canvas.example.com',
      'OPEN_CANVAS_PUBLIC_URL=https://canvas.example.com',
      'OPEN_CANVAS_ASSET_STORE=local',
    ].join('\n'),
    'utf8',
  );

  const fakeDocker = `#!/usr/bin/env bash
set -euo pipefail
echo "DOCKER|cwd=$(pwd)|env_file=\${OPEN_CANVAS_ENV_FILE:-}|domain=\${OPEN_CANVAS_DOMAIN:-}|image=\${OPEN_CANVAS_IMAGE:-}|vision_image=\${OPEN_CANVAS_VISION_IMAGE:-}|compose_profiles=\${COMPOSE_PROFILES-__UNSET__}|docker_config=\${DOCKER_CONFIG:-}|args=$*" >> "${logFile}"

if [[ "\${1:-}" == "login" ]]; then
  cat >/dev/null
  if [[ -n "\${DOCKER_CONFIG:-}" ]]; then
    mkdir -p "\${DOCKER_CONFIG}"
    echo '{"auths":{"ghcr.io":{"auth":"dGVzdA=="}}}' > "\${DOCKER_CONFIG}/config.json"
  fi
  exit 0
fi

if [[ "\${1:-}" == "inspect" ]]; then
  if [[ "\${FAKE_PRIOR_CONTAINER_MISSING:-0}" == "1" ]]; then
    exit 1
  fi
  if [[ "$*" == *"{{.Image}}"* ]]; then
    if [[ "$*" == *"cid-vision-1"* ]]; then
      echo "sha256:oldvisionimageid123"
    else
      echo "sha256:oldimageid123"
    fi
    exit 0
  fi
  if [[ "$*" == *".State.Health"* ]]; then
    if [[ "$*" == *"cid-vision-1"* ]]; then
      if [[ "\${FAKE_VISION_HEALTH_UNHEALTHY:-0}" == "1" ]] && [[ "\${OPEN_CANVAS_VISION_IMAGE:-}" == *":newsha"* ]]; then
        echo "unhealthy"
        exit 0
      fi
      echo "healthy"
      exit 0
    fi
    if [[ "\${FAKE_HEALTH_UNHEALTHY:-0}" == "1" ]] && [[ "\${OPEN_CANVAS_IMAGE:-}" == *":newsha"* ]]; then
      echo "unhealthy"
      exit 0
    fi
    echo "healthy"
    exit 0
  fi
fi

if [[ "\${1:-}" == "image" && "\${2:-}" == "inspect" ]]; then
  if [[ "\${FAKE_NO_REPO_DIGEST:-0}" == "1" ]]; then
    echo ""
  elif [[ "$*" == *"oldvisionimageid123"* ]]; then
    echo "ghcr.io/josua-tsx/open-canvas-vision@sha256:oldvisiondigest999"
  else
    echo "ghcr.io/josua-tsx/open-canvas@sha256:olddigest999"
  fi
  exit 0
fi

if [[ "\${1:-}" == "image" && "\${2:-}" == "prune" ]]; then
  exit 0
fi

if [[ "\${1:-}" == "compose" ]]; then
  # Strip -f <file>, --env-file <file>, --profile <name>
  shift
  while [[ $# -gt 0 ]]; do
    case "$1" in
      -f|--env-file|--profile)
        shift 2
        ;;
      *)
        break
        ;;
    esac
  done

  subcmd="\${1:-}"
  case "$subcmd" in
    ps)
      if [[ "$*" == *"open-canvas-vision"* ]]; then
        if [[ "\${FAKE_VISION_PRIOR_MISSING:-0}" == "1" || "\${FAKE_PRIOR_CONTAINER_MISSING:-0}" == "1" ]]; then
          exit 0
        fi
        echo "cid-vision-1"
        exit 0
      fi
      if [[ "\${FAKE_PRIOR_CONTAINER_MISSING:-0}" == "1" ]]; then
        exit 0
      fi
      echo "cid-open-canvas-1"
      exit 0
      ;;
    pull)
      if [[ -n "\${FAKE_PULL_SLEEP:-}" ]]; then
        sleep "\${FAKE_PULL_SLEEP}"
      fi
      if [[ "\${FAKE_PULL_FAIL:-0}" == "1" ]]; then
        echo "pull failed" >&2
        exit 1
      fi
      if [[ "$*" == *"open-canvas-vision"* && "\${FAKE_VISION_PULL_FAIL:-0}" == "1" ]]; then
        echo "vision pull failed" >&2
        exit 1
      fi
      exit 0
      ;;
    up)
      if [[ "\${FAKE_COMPOSE_UP_FAIL:-0}" == "1" ]] && [[ "\${OPEN_CANVAS_IMAGE:-}" == *":newsha"* ]]; then
        echo "dependency failed to start" >&2
        exit 1
      fi
      exit 0
      ;;
    rm)
      exit 0
      ;;
    logs)
      echo "simulated container log line ($*)"
      exit 0
      ;;
  esac
fi

exit 0
`;

  const fakeCurl = `#!/usr/bin/env bash
set -euo pipefail
echo "CURL|args=$*" >> "${logFile}"
if [[ "\${FAKE_CURL_FAIL:-0}" == "1" ]]; then
  exit 22
fi
echo '{"status":"ok","mode":"cloud","port":4321}'
`;

  writeFileSync(join(binDir, 'docker'), fakeDocker, 'utf8');
  writeFileSync(join(binDir, 'curl'), fakeCurl, 'utf8');
  chmodSync(join(binDir, 'docker'), 0o755);
  chmodSync(join(binDir, 'curl'), 0o755);

  return { root, binDir, homeDir, logFile, composeFile, envFile, stateFile, lockFile };
}

function runRelease(
  sb: ReturnType<typeof makeSandbox>,
  args: string[],
  extraEnv: Record<string, string> = {},
  stdin = 'ghp_test_readonly_token\n',
  cwd = sb.root,
) {
  return spawnSync('bash', [SCRIPT_PATH, ...args], {
    cwd,
    input: stdin,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: sb.homeDir,
      PATH: `${sb.binDir}:/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin`,
      ...extraEnv,
    },
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('deploy/deploy-release.sh (AC-2, AC-4)', () => {
  it('passes bash syntax check', () => {
    const res = spawnSync('bash', ['-n', SCRIPT_PATH], { encoding: 'utf8' });
    expect(res.status).toBe(0);
  });

  it('aborts preflight before calling docker when .env.cloud is missing or lacks required vars', () => {
    const sb = makeSandbox();
    rmSync(sb.envFile);

    const missingRes = runRelease(sb, [
      '--image',
      'ghcr.io/josua-tsx/open-canvas:newsha',
      '--env-file',
      sb.envFile,
      '--compose-file',
      sb.composeFile,
    ]);
    expect(missingRes.status).not.toBe(0);
    expect(existsSync(sb.logFile)).toBe(false);

    writeFileSync(sb.envFile, 'OPEN_CANVAS_DOMAIN=canvas.example.com\n', 'utf8');
    const missingPublicUrlRes = runRelease(sb, [
      '--image',
      'ghcr.io/josua-tsx/open-canvas:newsha',
      '--env-file',
      sb.envFile,
      '--compose-file',
      sb.composeFile,
    ]);
    expect(missingPublicUrlRes.status).not.toBe(0);
    expect(existsSync(sb.logFile)).toBe(false);
  });

  it('validates all 5 LITESTREAM_* vars when COMPOSE_PROFILES=backups is enabled', () => {
    const sb = makeSandbox();
    writeFileSync(
      sb.envFile,
      [
        'OPEN_CANVAS_DOMAIN=canvas.example.com',
        'OPEN_CANVAS_PUBLIC_URL=https://canvas.example.com',
        'COMPOSE_PROFILES=backups',
        'LITESTREAM_BUCKET=oc-backups',
      ].join('\n'),
      'utf8',
    );

    const res = runRelease(sb, [
      '--image',
      'ghcr.io/josua-tsx/open-canvas:newsha',
      '--env-file',
      sb.envFile,
      '--compose-file',
      sb.composeFile,
    ]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/LITESTREAM_ENDPOINT/);
    expect(existsSync(sb.logFile)).toBe(false);
  });

  it('canonicalizes relative --env-file, exports OPEN_CANVAS_DOMAIN, passes --profile backups, isolates DOCKER_CONFIG, saves LAST_GOOD_IMAGE, and prunes old images', () => {
    const sb = makeSandbox();
    writeFileSync(
      sb.envFile,
      [
        'OPEN_CANVAS_DOMAIN=canvas.example.com',
        'OPEN_CANVAS_PUBLIC_URL=https://canvas.example.com',
        'COMPOSE_PROFILES=backups',
        'LITESTREAM_BUCKET=b',
        'LITESTREAM_ENDPOINT=https://r2.example.com',
        'LITESTREAM_REGION=auto',
        'LITESTREAM_ACCESS_KEY_ID=key',
        'LITESTREAM_SECRET_ACCESS_KEY=secret',
      ].join('\n'),
      'utf8',
    );

    const res = runRelease(sb, [
      '--image',
      'ghcr.io/josua-tsx/open-canvas:newsha',
      '--ghcr-user',
      'josua-tsx',
      '--env-file',
      './.env.cloud',
      '--compose-file',
      sb.composeFile,
      '--state-file',
      sb.stateFile,
      '--lock-file',
      sb.lockFile,
      '--health-timeout',
      '5',
      '--health-interval',
      '1',
    ]);

    expect(res.status).toBe(0);
    expect(existsSync(join(sb.homeDir, '.docker', 'config.json'))).toBe(false);

    const log = readFileSync(sb.logFile, 'utf8');
    expect(log).toContain(`env_file=${realpathSync(sb.envFile)}`);
    expect(log).toContain('domain=canvas.example.com');
    expect(log).toContain('--profile backups');
    expect(log).toContain('up -d --no-build --no-deps open-canvas');
    expect(log).toContain('CURL|args=-fsS --max-time 5 https://canvas.example.com/api/health');
    expect(log).toContain('image prune -a -f --filter until=168h');

    const dockerConfigMatch = /docker_config=([^\s|]+)/.exec(log);
    expect(dockerConfigMatch?.[1]).toBeTruthy();
    expect(existsSync(dockerConfigMatch![1]!)).toBe(false);

    expect(readFileSync(sb.stateFile, 'utf8')).toContain(
      'LAST_GOOD_IMAGE=ghcr.io/josua-tsx/open-canvas:newsha',
    );
  });

  it('rolls back to immutable RepoDigest when docker compose up fails non-zero under set -euo pipefail', () => {
    const sb = makeSandbox();
    const res = runRelease(
      sb,
      [
        '--image',
        'ghcr.io/josua-tsx/open-canvas:newsha',
        '--env-file',
        sb.envFile,
        '--compose-file',
        sb.composeFile,
        '--state-file',
        sb.stateFile,
        '--lock-file',
        sb.lockFile,
        '--health-timeout',
        '3',
        '--health-interval',
        '1',
        '--skip-external-health',
      ],
      { FAKE_COMPOSE_UP_FAIL: '1' },
    );

    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('simulated container log line');

    const log = readFileSync(sb.logFile, 'utf8');
    expect(log).toContain('image=ghcr.io/josua-tsx/open-canvas@sha256:olddigest999');
    expect(existsSync(sb.stateFile)).toBe(false);
  });

  it('rolls back to container .Image ID when RepoDigest is absent and container becomes unhealthy', () => {
    const sb = makeSandbox();
    const res = runRelease(
      sb,
      [
        '--image',
        'ghcr.io/josua-tsx/open-canvas:newsha',
        '--env-file',
        sb.envFile,
        '--compose-file',
        sb.composeFile,
        '--state-file',
        sb.stateFile,
        '--lock-file',
        sb.lockFile,
        '--health-timeout',
        '2',
        '--health-interval',
        '1',
        '--skip-external-health',
      ],
      { FAKE_HEALTH_UNHEALTHY: '1', FAKE_NO_REPO_DIGEST: '1' },
    );

    expect(res.status).not.toBe(0);
    const log = readFileSync(sb.logFile, 'utf8');
    expect(log).toContain('image=sha256:oldimageid123');
  });

  it('exits non-zero cleanly on first-deploy failure when no previous image exists', () => {
    const sb = makeSandbox();
    const res = runRelease(
      sb,
      [
        '--image',
        'ghcr.io/josua-tsx/open-canvas:newsha',
        '--env-file',
        sb.envFile,
        '--compose-file',
        sb.composeFile,
        '--state-file',
        sb.stateFile,
        '--lock-file',
        sb.lockFile,
        '--health-timeout',
        '2',
        '--health-interval',
        '1',
      ],
      { FAKE_PRIOR_CONTAINER_MISSING: '1', FAKE_CURL_FAIL: '1' },
    );

    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/no previous image/i);
  });

  it('fails fast on concurrent lock contention without touching the active run DOCKER_CONFIG', async () => {
    const sb = makeSandbox();

    const first = spawn(
      'bash',
      [
        SCRIPT_PATH,
        '--image',
        'ghcr.io/josua-tsx/open-canvas:newsha',
        '--ghcr-user',
        'josua-tsx',
        '--env-file',
        sb.envFile,
        '--compose-file',
        sb.composeFile,
        '--state-file',
        sb.stateFile,
        '--lock-file',
        sb.lockFile,
        '--health-timeout',
        '3',
        '--health-interval',
        '1',
        '--skip-external-health',
      ],
      {
        cwd: sb.root,
        env: {
          ...process.env,
          HOME: sb.homeDir,
          PATH: `${sb.binDir}:/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin`,
          FAKE_PULL_SLEEP: '1',
        },
      },
    );
    first.stdin.write('ghp_first_token\n');
    first.stdin.end();

    // Wait briefly until first process holds the lock and starts pulling
    await new Promise((r) => setTimeout(r, 300));

    const second = runRelease(sb, [
      '--image',
      'ghcr.io/josua-tsx/open-canvas:secondsha',
      '--ghcr-user',
      'josua-tsx',
      '--env-file',
      sb.envFile,
      '--compose-file',
      sb.composeFile,
      '--state-file',
      sb.stateFile,
      '--lock-file',
      sb.lockFile,
      '--skip-external-health',
    ]);

    expect(second.status).not.toBe(0);
    expect(second.stderr).toMatch(/lock/i);

    const firstExit = await new Promise<number | null>((resolveExit) => {
      first.on('close', (code) => resolveExit(code));
    });
    expect(firstExit).toBe(0);
    expect(readFileSync(sb.stateFile, 'utf8')).toContain(
      'LAST_GOOD_IMAGE=ghcr.io/josua-tsx/open-canvas:newsha',
    );
  }, 15000);

  it('validates OPEN_CANVAS_VISION_URL and OPEN_CANVAS_VISION_TOKEN when COMPOSE_PROFILES includes vision (AC-6)', () => {
    const sb = makeSandbox();
    writeFileSync(
      sb.envFile,
      [
        'OPEN_CANVAS_DOMAIN=canvas.example.com',
        'OPEN_CANVAS_PUBLIC_URL=https://canvas.example.com',
        'COMPOSE_PROFILES=backups,vision',
        'LITESTREAM_BUCKET=b',
        'LITESTREAM_ENDPOINT=https://r2.example.com',
        'LITESTREAM_REGION=auto',
        'LITESTREAM_ACCESS_KEY_ID=key',
        'LITESTREAM_SECRET_ACCESS_KEY=secret',
        'OPEN_CANVAS_VISION_URL=http://open-canvas-vision:4322',
      ].join('\n'),
      'utf8',
    );

    const res = runRelease(sb, [
      '--image',
      'ghcr.io/josua-tsx/open-canvas:newsha',
      '--env-file',
      sb.envFile,
      '--compose-file',
      sb.composeFile,
    ]);
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/OPEN_CANVAS_VISION_TOKEN/);
    expect(existsSync(sb.logFile)).toBe(false);
  });

  it('pulls, deploys, healthchecks, and records LAST_GOOD_VISION_IMAGE when vision profile is active (AC-6)', () => {
    const sb = makeSandbox();
    writeFileSync(
      sb.envFile,
      [
        'OPEN_CANVAS_DOMAIN=canvas.example.com',
        'OPEN_CANVAS_PUBLIC_URL=https://canvas.example.com',
        'COMPOSE_PROFILES=backups,vision',
        'LITESTREAM_BUCKET=b',
        'LITESTREAM_ENDPOINT=https://r2.example.com',
        'LITESTREAM_REGION=auto',
        'LITESTREAM_ACCESS_KEY_ID=key',
        'LITESTREAM_SECRET_ACCESS_KEY=secret',
        'OPEN_CANVAS_VISION_URL=http://open-canvas-vision:4322',
        'OPEN_CANVAS_VISION_TOKEN=vision-secret-123',
      ].join('\n'),
      'utf8',
    );

    const res = runRelease(sb, [
      '--image',
      'ghcr.io/josua-tsx/open-canvas:newsha',
      '--vision-image',
      'ghcr.io/josua-tsx/open-canvas-vision:newsha',
      '--env-file',
      sb.envFile,
      '--compose-file',
      sb.composeFile,
      '--state-file',
      sb.stateFile,
      '--lock-file',
      sb.lockFile,
      '--health-timeout',
      '3',
      '--health-interval',
      '1',
      '--skip-external-health',
    ]);

    expect(res.status).toBe(0);
    const log = readFileSync(sb.logFile, 'utf8');
    expect(log).toContain('--profile backups --profile vision');
    expect(log).toContain('pull open-canvas-vision');
    expect(log).toContain('up -d --no-build --no-deps open-canvas-vision');

    const state = readFileSync(sb.stateFile, 'utf8');
    expect(state).toContain('LAST_GOOD_IMAGE=ghcr.io/josua-tsx/open-canvas:newsha');
    expect(state).toContain('LAST_GOOD_VISION_IMAGE=ghcr.io/josua-tsx/open-canvas-vision:newsha');
  });

  it('aborts cleanly before compose up when pulling open-canvas-vision fails (AC-6)', () => {
    const sb = makeSandbox();
    writeFileSync(
      sb.envFile,
      [
        'OPEN_CANVAS_DOMAIN=canvas.example.com',
        'OPEN_CANVAS_PUBLIC_URL=https://canvas.example.com',
        'COMPOSE_PROFILES=vision',
        'OPEN_CANVAS_VISION_URL=http://open-canvas-vision:4322',
        'OPEN_CANVAS_VISION_TOKEN=vision-secret-123',
      ].join('\n'),
      'utf8',
    );

    const res = runRelease(
      sb,
      [
        '--image',
        'ghcr.io/josua-tsx/open-canvas:newsha',
        '--vision-image',
        'ghcr.io/josua-tsx/open-canvas-vision:newsha',
        '--env-file',
        sb.envFile,
        '--compose-file',
        sb.composeFile,
        '--state-file',
        sb.stateFile,
        '--lock-file',
        sb.lockFile,
        '--skip-external-health',
      ],
      { FAKE_VISION_PULL_FAIL: '1' },
    );

    expect(res.status).not.toBe(0);
    const log = readFileSync(sb.logFile, 'utf8');
    expect(log).toContain('pull open-canvas-vision');
    expect(log).not.toContain('up -d');
  });

  it('rolls back both open-canvas and open-canvas-vision on steady-state vision healthcheck failure (AC-6)', () => {
    const sb = makeSandbox();
    writeFileSync(
      sb.envFile,
      [
        'OPEN_CANVAS_DOMAIN=canvas.example.com',
        'OPEN_CANVAS_PUBLIC_URL=https://canvas.example.com',
        'COMPOSE_PROFILES=vision',
        'OPEN_CANVAS_VISION_URL=http://open-canvas-vision:4322',
        'OPEN_CANVAS_VISION_TOKEN=vision-secret-123',
      ].join('\n'),
      'utf8',
    );

    const res = runRelease(
      sb,
      [
        '--image',
        'ghcr.io/josua-tsx/open-canvas:newsha',
        '--vision-image',
        'ghcr.io/josua-tsx/open-canvas-vision:newsha',
        '--env-file',
        sb.envFile,
        '--compose-file',
        sb.composeFile,
        '--state-file',
        sb.stateFile,
        '--lock-file',
        sb.lockFile,
        '--health-timeout',
        '2',
        '--health-interval',
        '1',
        '--skip-external-health',
      ],
      { FAKE_VISION_HEALTH_UNHEALTHY: '1' },
    );

    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('logs --tail=100 open-canvas');
    expect(res.stderr).toContain('logs --tail=100 open-canvas-vision');

    const log = readFileSync(sb.logFile, 'utf8');
    expect(log).toContain('image=ghcr.io/josua-tsx/open-canvas@sha256:olddigest999');
    expect(log).toContain(
      'vision_image=ghcr.io/josua-tsx/open-canvas-vision@sha256:oldvisiondigest999',
    );
  });

  it('stops and removes failed first-time open-canvas-vision container while restoring open-canvas (AC-6)', () => {
    const sb = makeSandbox();
    writeFileSync(
      sb.envFile,
      [
        'OPEN_CANVAS_DOMAIN=canvas.example.com',
        'OPEN_CANVAS_PUBLIC_URL=https://canvas.example.com',
        'COMPOSE_PROFILES=backups,vision',
        'LITESTREAM_BUCKET=b',
        'LITESTREAM_ENDPOINT=https://r2.example.com',
        'LITESTREAM_REGION=auto',
        'LITESTREAM_ACCESS_KEY_ID=key',
        'LITESTREAM_SECRET_ACCESS_KEY=secret',
        'OPEN_CANVAS_VISION_URL=http://open-canvas-vision:4322',
        'OPEN_CANVAS_VISION_TOKEN=vision-secret-123',
      ].join('\n'),
      'utf8',
    );

    const res = runRelease(
      sb,
      [
        '--image',
        'ghcr.io/josua-tsx/open-canvas:newsha',
        '--vision-image',
        'ghcr.io/josua-tsx/open-canvas-vision:newsha',
        '--env-file',
        sb.envFile,
        '--compose-file',
        sb.composeFile,
        '--state-file',
        sb.stateFile,
        '--lock-file',
        sb.lockFile,
        '--health-timeout',
        '2',
        '--health-interval',
        '1',
        '--skip-external-health',
      ],
      { FAKE_VISION_HEALTH_UNHEALTHY: '1', FAKE_VISION_PRIOR_MISSING: '1' },
    );

    expect(res.status).not.toBe(0);
    const log = readFileSync(sb.logFile, 'utf8');
    expect(log).toContain('rm -sf open-canvas-vision');
    // Final rollback up should run with backups profile only (not vision) and override COMPOSE_PROFILES
    expect(log).toContain('compose_profiles=backups|');
    expect(log).toContain('--profile backups up -d --no-build');
    expect(log).toContain('image=ghcr.io/josua-tsx/open-canvas@sha256:olddigest999');
  });
});
