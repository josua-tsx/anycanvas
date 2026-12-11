import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');
const SCRIPT_PATH = join(REPO_ROOT, 'deploy', 'bootstrap-vps.sh');

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('deploy/bootstrap-vps.sh (AC-1)', () => {
  it('passes bash syntax check', () => {
    const res = spawnSync('bash', ['-n', SCRIPT_PATH], { encoding: 'utf8' });
    expect(res.status).toBe(0);
  });

  it('aborts when --ssh-pubkey is missing or invalid', () => {
    const missing = spawnSync('bash', [SCRIPT_PATH], { encoding: 'utf8' });
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toMatch(/--ssh-pubkey/i);

    const invalid = spawnSync('bash', [SCRIPT_PATH, '--ssh-pubkey', 'not-a-valid-key'], {
      encoding: 'utf8',
    });
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toMatch(/valid SSH public key/i);
  });

  it('aborts cleanly when invoked without root privileges', () => {
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
      return;
    }
    const res = spawnSync(
      'bash',
      [SCRIPT_PATH, '--ssh-pubkey', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITestKey user@host'],
      { encoding: 'utf8' },
    );
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/root|sudo/i);
  });

  it('formats known_hosts entries for default placeholder, host, and non-22 SSH ports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-bootstrap-test-'));
    tempDirs.push(dir);
    const pubFile = join(dir, 'ssh_host_ed25519_key.pub');
    writeFileSync(
      pubFile,
      'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyBase64 root@vps\n',
      'utf8',
    );

    const defaultHost = spawnSync('bash', [SCRIPT_PATH, '--format-known-hosts', pubFile], {
      encoding: 'utf8',
    });
    expect(defaultHost.status).toBe(0);
    expect(defaultHost.stdout.trim()).toBe(
      '<VPS_HOST> ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyBase64',
    );

    const customHost = spawnSync(
      'bash',
      [SCRIPT_PATH, '--host', '203-0-113-10.sslip.io', '--format-known-hosts', pubFile],
      { encoding: 'utf8' },
    );
    expect(customHost.status).toBe(0);
    expect(customHost.stdout.trim()).toBe(
      '203-0-113-10.sslip.io ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyBase64',
    );

    const customPort = spawnSync(
      'bash',
      [
        SCRIPT_PATH,
        '--host',
        '203-0-113-10.sslip.io',
        '--ssh-port',
        '2222',
        '--format-known-hosts',
        pubFile,
      ],
      { encoding: 'utf8' },
    );
    expect(customPort.status).toBe(0);
    expect(customPort.stdout.trim()).toBe(
      '[203-0-113-10.sslip.io]:2222 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyBase64',
    );
  });

  it('includes idempotent UFW, Docker, deploy user, and authorized_keys guards', () => {
    const script = readFileSync(SCRIPT_PATH, 'utf8');
    expect(script).toContain('ufw allow OpenSSH');
    expect(script).toContain('ufw allow 80/tcp');
    expect(script).toContain('ufw allow 443/tcp');
    expect(script).toContain('ufw allow 443/udp');
    expect(script).toContain('usermod -aG docker');
    expect(script).toContain('grep -qxF');
    expect(script).toContain('chmod 600');
  });
});
