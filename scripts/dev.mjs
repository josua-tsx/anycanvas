import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const logsDir = join(repoRoot, '.logs');
const logPath = join(logsDir, 'dev-server.log');
const envPath = join(repoRoot, '.env');

try {
  process.loadEnvFile?.(envPath);
} catch {
  // Optional .env file
}

mkdirSync(logsDir, { recursive: true });
const logStream = createWriteStream(logPath, { flags: 'a' });
logStream.on('error', () => {});

function writeLog(chunk) {
  if (!logStream.writableEnded && !logStream.destroyed) {
    logStream.write(chunk);
  }
}

writeLog(`\n--- open-canvas dev started at ${new Date().toISOString()} ---\n`);

const isWindows = process.platform === 'win32';
const pnpmCmd = isWindows ? 'pnpm.cmd' : 'pnpm';

const serverProc = spawn(pnpmCmd, ['run', 'dev:server'], {
  cwd: repoRoot,
  env: process.env,
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: !isWindows,
});

const clientProc = spawn(pnpmCmd, ['run', 'dev:client'], {
  cwd: repoRoot,
  env: process.env,
  stdio: 'inherit',
  detached: !isWindows,
});

function resolveLocalVisionLoopback() {
  if (process.env.OPEN_CANVAS_MODE?.trim() !== 'cloud') {
    return null;
  }
  const rawUrl = process.env.OPEN_CANVAS_VISION_URL?.trim();
  const token = process.env.OPEN_CANVAS_VISION_TOKEN?.trim();
  if (!rawUrl || !token) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== 'http:' ||
      (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost')
    ) {
      return null;
    }
    return {
      host: parsed.hostname,
      port: parsed.port || '4322',
    };
  } catch {
    return null;
  }
}

const localVision = resolveLocalVisionLoopback();
const visionProc = localVision
  ? spawn(pnpmCmd, ['exec', 'tsx', 'src/server/vision/index.ts'], {
      cwd: repoRoot,
      env: {
        ...process.env,
        HOST: localVision.host,
        PORT: localVision.port,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !isWindows,
    })
  : null;

if (visionProc) {
  visionProc.stdout.on('data', (chunk) => {
    process.stdout.write(chunk);
    writeLog(chunk);
  });
  visionProc.stderr.on('data', (chunk) => {
    process.stderr.write(chunk);
    writeLog(chunk);
  });
}

serverProc.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  writeLog(chunk);
});

serverProc.stderr.on('data', (chunk) => {
  process.stderr.write(chunk);
  writeLog(chunk);
});

let shuttingDown = false;
let finalized = false;

function finalize(exitCode) {
  if (finalized) {
    return;
  }
  finalized = true;
  if (logStream.writableEnded || logStream.destroyed) {
    process.exit(exitCode);
    return;
  }
  logStream.end(() => {
    process.exit(exitCode);
  });
}

function killChild(child, sig) {
  if (child.exitCode !== null || child.signalCode !== null || typeof child.pid !== 'number') {
    return;
  }
  if (isWindows && sig === 'SIGKILL') {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    return;
  }
  if (!isWindows) {
    try {
      process.kill(-child.pid, sig);
      return;
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'ESRCH') {
        return;
      }
    }
  }
  try {
    child.kill(sig);
  } catch {
    // Process already exited.
  }
}

function shutdown(signal, exitCode) {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  killChild(serverProc, signal);
  killChild(clientProc, signal);
  if (visionProc) {
    killChild(visionProc, signal);
  }

  const forceTimer = setTimeout(() => {
    killChild(serverProc, 'SIGKILL');
    killChild(clientProc, 'SIGKILL');
    if (visionProc) {
      killChild(visionProc, 'SIGKILL');
    }
    finalize(exitCode);
  }, 3000);
  forceTimer.unref();

  let remaining = 0;
  const onDone = () => {
    remaining -= 1;
    if (remaining <= 0) {
      clearTimeout(forceTimer);
      finalize(exitCode);
    }
  };

  if (serverProc.exitCode === null && serverProc.signalCode === null) {
    remaining += 1;
    serverProc.once('close', onDone);
  }
  if (clientProc.exitCode === null && clientProc.signalCode === null) {
    remaining += 1;
    clientProc.once('exit', onDone);
  }
  if (visionProc && visionProc.exitCode === null && visionProc.signalCode === null) {
    remaining += 1;
    visionProc.once('close', onDone);
  }
  if (remaining === 0) {
    clearTimeout(forceTimer);
    finalize(exitCode);
  }
}

process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('SIGTERM', () => shutdown('SIGTERM', 0));

serverProc.on('error', (err) => {
  const msg = `[dev] failed to spawn dev:server: ${err.message}\n`;
  process.stderr.write(msg);
  writeLog(msg);
  shutdown('SIGTERM', 1);
});

clientProc.on('error', (err) => {
  const msg = `[dev] failed to spawn dev:client: ${err.message}\n`;
  process.stderr.write(msg);
  writeLog(msg);
  shutdown('SIGTERM', 1);
});

serverProc.on('exit', (code, signal) => {
  if (!shuttingDown) {
    const status = typeof code === 'number' && code !== 0 ? code : 1;
    const msg = `[dev] dev:server exited unexpectedly (code=${String(code)}, signal=${String(signal)})\n`;
    process.stderr.write(msg);
    writeLog(msg);
    shutdown('SIGTERM', status);
  }
});

clientProc.on('exit', (code, signal) => {
  if (!shuttingDown) {
    const status = typeof code === 'number' && code !== 0 ? code : 1;
    const msg = `[dev] dev:client exited unexpectedly (code=${String(code)}, signal=${String(signal)})\n`;
    process.stderr.write(msg);
    writeLog(msg);
    shutdown('SIGTERM', status);
  }
});

if (visionProc) {
  visionProc.on('error', (err) => {
    const msg = `[dev] failed to spawn open-canvas-vision: ${err.message}\n`;
    process.stderr.write(msg);
    writeLog(msg);
  });
  visionProc.on('exit', (code, signal) => {
    if (!shuttingDown) {
      const msg = `[dev] open-canvas-vision exited (code=${String(code)}, signal=${String(signal)})\n`;
      process.stderr.write(msg);
      writeLog(msg);
    }
  });
}
