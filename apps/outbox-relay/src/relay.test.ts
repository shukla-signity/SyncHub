import { describe, expect, it, vi } from 'vitest';
import { startRelayLoop } from './relay';

const BATCH = 10;

describe('startRelayLoop', () => {
  it('empties a full backlog without waiting between batches', async () => {
    const results = [BATCH, BATCH, 3];
    const publishBatch = vi.fn(async () => results.shift() ?? 0);
    const onPublished = vi.fn();
    const loop = startRelayLoop({
      publishBatch,
      batchSize: BATCH,
      pollIntervalMs: 60_000, // a wait before the last batch would time the test out
      onPublished,
    });
    await vi.waitFor(() => expect(publishBatch).toHaveBeenCalledTimes(3));
    await loop.stop();
    expect(onPublished.mock.calls.flat()).toEqual([BATCH, BATCH, 3]);
  });

  it('keeps going after errors and counts them until one batch works', async () => {
    let calls = 0;
    const failures: number[] = [];
    const publishBatch = vi.fn(async () => {
      calls += 1;
      if (calls <= 2 || calls === 4) throw new Error('redis down');
      return 0;
    });
    const loop = startRelayLoop({
      publishBatch,
      batchSize: BATCH,
      pollIntervalMs: 1,
      onError: (_err, n) => failures.push(n),
    });
    await vi.waitFor(() => expect(calls).toBeGreaterThan(4), { timeout: 5000 });
    await loop.stop();
    expect(failures).toEqual([1, 2, 1]);
  });

  it('stop() waits for the batch in progress and cuts the wait short', async () => {
    let finish!: () => void;
    let finished = false;
    const loop = startRelayLoop({
      publishBatch: async () => {
        await new Promise<void>((r) => (finish = r));
        finished = true;
        return 0;
      },
      batchSize: BATCH,
      pollIntervalMs: 60_000,
    });
    const stopped = loop.stop();
    finish();
    await stopped;
    expect(finished).toBe(true);
  });
});
