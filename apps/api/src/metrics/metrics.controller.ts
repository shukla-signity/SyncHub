import { Controller, Get, Header, Inject } from '@nestjs/common';
import { Public } from '../identity/principal';
import { METRICS, type ApiMetrics } from './metrics';

/** Prometheus scrape endpoint. Only reachable on the internal network (see compose). */
@Public()
@Controller()
export class MetricsController {
  constructor(@Inject(METRICS) private readonly metrics: ApiMetrics) {}

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  async scrape(): Promise<string> {
    return this.metrics.registry.metrics();
  }
}
