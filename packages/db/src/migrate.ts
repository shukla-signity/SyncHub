import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { join } from 'node:path';

export const MIGRATIONS_DIR = join(__dirname, '..', 'migrations');

export interface RolePasswords {
  app_rw?: string;
  worker_rw?: string;
  pgbouncer_auth?: string;
  ingestion_rw?: string;
  relay_rw?: string;
}

/** Quotes a string as an SQL literal (ALTER ROLE cannot take bind parameters). */
function literal(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Applies pending migrations as the migrator (owner) role, then enables LOGIN for the app roles
 * with passwords taken from env/secrets, so no password is ever stored in a migration file.
 */
export async function runMigrations(
  migratorUrl: string,
  passwords: RolePasswords = {},
): Promise<void> {
  const pool = new Pool({ connectionString: migratorUrl, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_DIR });
    for (const [role, password] of Object.entries(passwords)) {
      if (!password) continue;
      if (!/^[a-z_]+$/.test(role)) throw new Error('invalid role name');
      await pool.query(`ALTER ROLE ${role} LOGIN PASSWORD ${literal(password)}`);
    }
  } finally {
    await pool.end();
  }
}
