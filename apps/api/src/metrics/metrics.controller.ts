import { Controller, Get, Header, Inject } from '@nestjs/common';
import { METRICS, type ApiMetrics } from './metrics';

/** Prometheus scrape endpoint. Only reachable on the internal network (see compose). */
@Controller()
export class MetricsController {
  constructor(@Inject(METRICS) private readonly metrics: ApiMetrics) {}

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  async scrape(): Promise<string> {
    return this.metrics.registry.metrics();
  }
}
