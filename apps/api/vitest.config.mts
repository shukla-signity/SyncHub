import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC is needed so Nest's decorator metadata works under Vitest.
export default defineConfig({
  test: { include: ['src/**/*.test.ts', 'test/**/*.test.ts'] },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
