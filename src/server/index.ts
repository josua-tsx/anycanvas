import { ConfigError } from './runtime-config.js';
import { PortInUseError, startCanvasServer } from './server.js';

async function main(): Promise<void> {
  const handle = await startCanvasServer();
  console.log(`Open Canvas server listening on ${handle.url}`);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    await handle.close();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

main().catch((err) => {
  if (err instanceof PortInUseError || err instanceof ConfigError) {
    console.error(err.message);
    process.exit(1);
  }
  console.error(err);
  process.exit(1);
});
