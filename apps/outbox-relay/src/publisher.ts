import type { DomainEventJob } from '@synchub/queue';
import { DOMAIN_EVENTS_QUEUE } from '@synchub/queue';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export interface Publisher {
  /** Resolves only when Redis has accepted every job. */
  publish(jobs: DomainEventJob[]): Promise<void>;
  close(): Promise<void>;
}

const PUBLISH_TIMEOUT_MS = 5000;

/** The relay publishes inside a database transaction, so a Redis problem must fail fast. */
export function createPublisher(
  redisUrl: string,
  opts: { prefix?: string; onError?: (err: Error) => void } = {},
): Publisher {
  const redis = new Redis(redisUrl, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: PUBLISH_TIMEOUT_MS,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  });
  const onError = opts.onError ?? (() => undefined);
  redis.on('error', onError);

  // Created on first use, once Redis is ready: a Queue reads the server version when it is built,
  // and one built while Redis is down fails that check and stays broken for good.
  let queue: Queue | undefined;
  const readyQueue = async (): Promise<Queue> => {
    if (queue) return queue;
    const created = new Queue(DOMAIN_EVENTS_QUEUE, {
      connection: redis,
      prefix: opts.prefix,
      skipWaitingForReady: true,
    });
    created.on('error', onError);
    await created.waitUntilReady();
    queue = created;
    return created;
  };

  return {
    async publish(jobs) {
      if (redis.status !== 'ready') throw new Error(`Redis is not ready (${redis.status})`);
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Redis publish timed out')), PUBLISH_TIMEOUT_MS);
      });
      try {
        // If the jobs land after the timeout, they are published again under the same job ids.
        await Promise.race([readyQueue().then((q) => q.addBulk(jobs)), timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
    async close() {
      await queue?.close();
      redis.disconnect();
    },
  };
}
