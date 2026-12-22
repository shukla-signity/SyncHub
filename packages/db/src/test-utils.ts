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

const dotenv = { ...readDotEnv(), ...process.env };
const TEST_DB = 'synchub_test';
const APP_PASSWORD = 'test-app-password';

export interface TestDb {
  /** Superuser connection used only to seed data (superusers bypass RLS). */
  admin: Pool;
  /** Connection as the real `app_rw` role: this is what the application uses. */
  app: DbHandle;
  close(): Promise<void>;
}

/** Creates a fresh `synchub_test` database on the compose Postgres, migrates it and connects. */
export async function setupTestDb(): Promise<TestDb> {
  const user = dotenv.POSTGRES_USER ?? 'synchub';
  const password = encodeURIComponent(dotenv.POSTGRES_PASSWORD ?? '');
  const port = dotenv.POSTGRES_HOST_PORT ?? '5442';
  const base = `postgres://${user}:${password}@127.0.0.1:${port}`;

  const root = new Pool({ connectionString: `${base}/postgres`, max: 1 });
  await root.query(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await root.query(`CREATE DATABASE ${TEST_DB}`);
  await root.end();

  await runMigrations(`${base}/${TEST_DB}`, { app_rw: APP_PASSWORD });

  const admin = new Pool({ connectionString: `${base}/${TEST_DB}`, max: 2 });
  const app = createDb(`postgres://app_rw:${APP_PASSWORD}@127.0.0.1:${port}/${TEST_DB}`, {
    max: 4,
  });
  return {
    admin,
    app,
    close: async () => {
      await app.close();
      await admin.end();
    },
  };
}
