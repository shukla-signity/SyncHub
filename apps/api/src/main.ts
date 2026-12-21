// Must stay the first import: it loads config and starts tracing.
import { config, stopTracing } from './instrument';

import { Logger } from 'nestjs-pino';
import { createApp } from './bootstrap';
import { HealthService } from './health/health.service';

async function main(): Promise<void> {
  const app = await createApp(config);
  await app.listen({ port: config.PORT, host: config.HOST });

  // Graceful shutdown: fail readiness first, then stop accepting requests,
  // let in-flight requests finish, run Nest shutdown hooks, flush traces.
  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.get(HealthService).markShuttingDown();
    app.get(Logger).log(`${signal} received, shutting down`);
    await app.close();
    await stopTracing();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  // The logger may not exist yet (e.g. bad config), so write a minimal JSON line.
  process.stderr.write(
    `${JSON.stringify({ level: 'fatal', msg: 'startup failed', err: String(err) })}\n`,
  );
  process.exit(1);
});
