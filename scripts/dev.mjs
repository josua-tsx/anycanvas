import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const logsDir = join(repoRoot, '.logs');
const logPath = join(logsDir, 'dev-server.log');

mkdirSync(logsDir, { recursive: true });
const logStream = createWriteStream(logPath, { flags: 'a' });
logStream.write(`\n--- open-canvas dev started at ${new Date().toISOString()} ---\n`);

const pnpmCmd = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

const serverProc = spawn(pnpmCmd, ['run', 'dev:server'], {
  cwd: repoRoot,
  env: process.env,
  stdio: ['ignore', 'pipe', 'pipe'],
});

const clientProc = spawn(pnpmCmd, ['run', 'dev:client'], {
  cwd: repoRoot,
  env: process.env,
  stdio: 'inherit',
});

serverProc.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  logStream.write(chunk);
});

serverProc.stderr.on('data', (chunk) => {
  process.stderr.write(chunk);
  logStream.write(chunk);
});

let shuttingDown = false;

function shutdown(signal, exitCode) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  const killChild = (child) => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill(signal);
    }
  };

  killChild(serverProc);
  killChild(clientProc);

  const forceTimer = setTimeout(() => {
    killChild(serverProc);
    killChild(clientProc);
    logStream.end(() => {
      process.exit(exitCode);
    });
  }, 3000);
  forceTimer.unref();

  let remaining = 0;
  const onDone = () => {
    remaining -= 1;
    if (remaining <= 0) {
      clearTimeout(forceTimer);
      logStream.end(() => {
        process.exit(exitCode);
      });
    }
  };

  for (const child of [serverProc, clientProc]) {
    if (child.exitCode === null && child.signalCode === null) {
      remaining += 1;
      child.once('exit', onDone);
    }
  }
  if (remaining === 0) {
    clearTimeout(forceTimer);
    logStream.end(() => {
      process.exit(exitCode);
    });
  }
}

process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));

serverProc.on('exit', (code, signal) => {
  if (!shuttingDown) {
    const status = typeof code === 'number' && code !== 0 ? code : 1;
    process.stderr.write(
      `[dev] dev:server exited unexpectedly (code=${String(code)}, signal=${String(signal)})\n`,
    );
    shutdown('SIGTERM', status);
  }
});

clientProc.on('exit', (code, signal) => {
  if (!shuttingDown) {
    const status = typeof code === 'number' && code !== 0 ? code : 1;
    process.stderr.write(
      `[dev] dev:client exited unexpectedly (code=${String(code)}, signal=${String(signal)})\n`,
    );
    shutdown('SIGTERM', status);
  }
});
