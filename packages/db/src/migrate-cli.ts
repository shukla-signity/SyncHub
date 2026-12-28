import { loadConfig, z } from '@synchub/config';
import { runMigrations } from './migrate';

const env = loadConfig(
  z.object({
    MIGRATOR_DATABASE_URL: z.string().url(),
    APP_DB_PASSWORD: z.string().min(8).optional(),
    WORKER_DB_PASSWORD: z.string().min(8).optional(),
    PGBOUNCER_AUTH_PASSWORD: z.string().min(8).optional(),
    INGESTION_DB_PASSWORD: z.string().min(8).optional(),
    RELAY_DB_PASSWORD: z.string().min(8).optional(),
  }),
);

runMigrations(env.MIGRATOR_DATABASE_URL, {
  app_rw: env.APP_DB_PASSWORD,
  worker_rw: env.WORKER_DB_PASSWORD,
  pgbouncer_auth: env.PGBOUNCER_AUTH_PASSWORD,
  ingestion_rw: env.INGESTION_DB_PASSWORD,
  relay_rw: env.RELAY_DB_PASSWORD,
}).then(
  () => process.stdout.write('migrations applied\n'),
  (err: unknown) => {
    process.stderr.write(`migration failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  },
);
