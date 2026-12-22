import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// Needs the compose Postgres (profile core). Runs real Better Auth against a throwaway database.
export default defineConfig({
  test: {
    include: ['test/**/*.integration.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 90_000,
    fileParallelism: false,
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
