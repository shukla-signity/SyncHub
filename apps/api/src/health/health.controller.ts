import { Controller, Get, HttpCode, Res } from '@nestjs/common';
import { Public } from '../identity/principal';
import type { FastifyReply } from 'fastify';
import { HealthService } from './health.service';

@Public()
@Controller()
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** Liveness: the process is up. Never checks dependencies (avoids restart storms). */
  @Get('healthz')
  @HttpCode(200)
  liveness() {
    return { status: 'ok' };
  }

  /** Readiness: dependencies reachable and not shutting down. */
  @Get('readyz')
  async readiness(@Res({ passthrough: true }) reply: FastifyReply) {
    const result = await this.health.readiness();
    reply.status(result.ok ? 200 : 503);
    return { status: result.ok ? 'ok' : 'unavailable', checks: result.checks };
  }
}
