import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { DbHandle } from '@synchub/db';
import { DB } from '../identity/tokens';
import type { ReadinessCheck } from './health.service';
import { HealthService } from './health.service';

export const DB_CHECK_TIMEOUT_MS = 1_000;

/**
 * Readiness check for Postgres: `SELECT 1` must answer within the timeout.
 * /readyz is public, so the result is only "unreachable" or "timeout". The driver's message
 * (which names hosts and ports) goes to the log instead.
 */
export function postgresCheck(
  pool: Pick<DbHandle['pool'], 'query'>,
  log: Pick<Logger, 'warn'>,
  timeoutMs = DB_CHECK_TIMEOUT_MS,
): ReadinessCheck {
  return async () => {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    });
    try {
      await Promise.race([pool.query('SELECT 1'), timeout]);
    } catch (err) {
      const reason = err instanceof Error && err.message === 'timeout' ? 'timeout' : 'unreachable';
      const detail = err instanceof Error ? err.message : String(err);
      log.warn(`readiness check postgres failed (${reason}): ${detail}`);
      throw new Error(reason, { cause: err });
    } finally {
      clearTimeout(timer);
    }
  };
}

@Injectable()
export class DbReadiness implements OnModuleInit {
  private readonly log = new Logger('Readiness');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly health: HealthService,
  ) {}

  onModuleInit(): void {
    this.health.register('postgres', postgresCheck(this.handle.pool, this.log));
  }
}
