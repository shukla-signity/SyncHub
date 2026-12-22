import { z } from '@synchub/config';
import { withContext, type Logger } from '@synchub/observability';
import type { Job } from 'bullmq';

export const HELLO_QUEUE = 'hello';

/** Every job payload is external input, so it is validated. tenant_id is optional for system jobs. */
export const helloPayloadSchema = z.object({
  name: z.string().min(1).max(100).default('world'),
  tenant_id: z.string().optional(),
});

export type HelloPayload = z.infer<typeof helloPayloadSchema>;

export async function processHello(
  job: Pick<Job, 'id' | 'data' | 'attemptsMade'>,
  logger: Logger,
): Promise<{ greeting: string }> {
  // Invalid payloads can never succeed on retry; the zod error is thrown to fail the job.
  const payload = helloPayloadSchema.parse(job.data);
  const log = withContext(logger, {
    job_id: job.id,
    attempt: job.attemptsMade + 1,
    ...(payload.tenant_id ? { tenant_id: payload.tenant_id } : {}),
  });
  log.info({ queue: HELLO_QUEUE }, 'hello job processing');
  return { greeting: `Hello, ${payload.name}!` };
}
