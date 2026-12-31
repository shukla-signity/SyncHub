import { describe, expect, it } from 'vitest';
import { closeInOrder } from './shutdown';

describe('closeInOrder', () => {
  it('waits for each resource in order, even when one fails', async () => {
    const order: string[] = [];
    const slowWorker = {
      close: async () => {
        await new Promise((r) => setTimeout(r, 30)); // in-flight job finishing
        order.push('worker');
      },
    };
    const bad = {
      close: async () => {
        throw new Error('boom');
      },
    };
    const redis = { close: async () => void order.push('redis') };
    const errors = await closeInOrder([slowWorker, bad, redis]);
    expect(order).toEqual(['worker', 'redis']);
    expect(errors.map((e) => e.message)).toEqual(['boom']);
  });
});
