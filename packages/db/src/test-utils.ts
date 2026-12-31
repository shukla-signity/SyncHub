import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { createDb, type DbHandle } from './client';
import { runMigrations } from './migrate';

function readDotEnv(): Record<string, string> {
  try {
    const text = readFileSync(join(__dirname, '..', '..', '..', '.env'), 'utf8');
    return Object.fromEntries(
      text
        .split('\n')
        .filter((l) => l && !l.startsWith('#') && l.includes('='))
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    );
  } catch {
    return {};
  }
}

/** .env with the process environment on top, for tests that need other compose services. */
export const dotenv: Record<string, string | undefined> = { ...readDotEnv(), ...process.env };
// Roles are cluster-wide: reuse the dev password so a test run does not lock the dev stack out.
const APP_PASSWORD = dotenv.APP_DB_PASSWORD ?? 'test-app-password';

export interface TestDb {
  /** Superuser connection used only to seed data (superusers bypass RLS). */
  admin: Pool;
  /** Connection as the real `app_rw` role: this is what the application uses. */
  app: DbHandle;
  /** URL of the app_rw connection, for services that create their own pool. */
  appUrl: string;
  /** The other service roles, for grant and RLS tests. */
  worker: DbHandle;
  ingestion: DbHandle;
  ingestionUrl: string;
  relay: DbHandle;
  /** The compose Redis. Tests use their own key prefix, so the dev queues are untouched. */
  redisUrl: string;
  close(): Promise<void>;
}

/** Creates a fresh `synchub_test` database on the compose Postgres, migrates it and connects. */
export async function setupTestDb(dbName = 'synchub_test'): Promise<TestDb> {
  const user = dotenv.POSTGRES_USER ?? 'synchub';
  const password = encodeURIComponent(dotenv.POSTGRES_PASSWORD ?? '');
  const port = dotenv.POSTGRES_HOST_PORT ?? '5442';
  const base = `postgres://${user}:${password}@127.0.0.1:${port}`;

  const root = new Pool({ connectionString: `${base}/postgres`, max: 1 });
  await root.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await root.query(`CREATE DATABASE ${dbName}`);
  await root.end();

  // Keys are role names; values come from .env for the same reason as APP_PASSWORD.
  const passwords = {
    app_rw: APP_PASSWORD,
    worker_rw: dotenv.WORKER_DB_PASSWORD ?? 'test-worker-password',
    ingestion_rw: dotenv.INGESTION_DB_PASSWORD ?? 'test-ingestion-password',
    relay_rw: dotenv.RELAY_DB_PASSWORD ?? 'test-relay-password',
  };
  await runMigrations(`${base}/${dbName}`, passwords);

  const admin = new Pool({ connectionString: `${base}/${dbName}`, max: 2 });
  // TEST_VIA_PGBOUNCER=1 sends the app connection through pgbouncer (transaction pooling), like prod.
  const appPort = dotenv.TEST_VIA_PGBOUNCER === '1' ? (dotenv.PGBOUNCER_HOST_PORT ?? '6442') : port;
  const urlFor = (role: keyof typeof passwords) =>
    `postgres://${role}:${encodeURIComponent(passwords[role])}@127.0.0.1:${appPort}/${dbName}`;
  const appUrl = urlFor('app_rw');
  const app = createDb(appUrl, { max: 4 });
  const worker = createDb(urlFor('worker_rw'), { max: 2 });
  const ingestionUrl = urlFor('ingestion_rw');
  const ingestion = createDb(ingestionUrl, { max: 4 });
  const relay = createDb(urlFor('relay_rw'), { max: 2 });
  return {
    admin,
    app,
    appUrl,
    worker,
    ingestion,
    ingestionUrl,
    relay,
    redisUrl: `redis://127.0.0.1:${dotenv.REDIS_HOST_PORT ?? '6379'}`,
    close: async () => {
      await Promise.all([app.close(), worker.close(), ingestion.close(), relay.close()]);
      await admin.end();
    },
  };
}
