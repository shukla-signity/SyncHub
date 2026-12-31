import { defineConfig } from 'vitest/config';

// Needs the compose Postgres and Redis (profile core) running.
export default defineConfig({
  test: {
    include: ['test/**/*.integration.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
