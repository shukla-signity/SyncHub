import { describe, expect, it, vi } from 'vitest';
import { withTenant, type Db } from './client';

describe('withTenant', () => {
  it('rejects a tenant id that is not a UUID before touching the database', async () => {
    const transaction = vi.fn();
    const db = { transaction } as unknown as Db;
    await expect(withTenant(db, "x'; DROP TABLE tenants;--", async () => 1)).rejects.toThrow(
      /UUID/,
    );
    expect(transaction).not.toHaveBeenCalled();
  });
});
