import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // Run test files one at a time. With files in parallel, the hundreds of short-lived
    // supertest servers occasionally left one request hanging (1 in 10 runs hit the 5 s
    // timeout; 0 in 10 sequentially). The whole suite still takes about 2 seconds.
    fileParallelism: false,
    setupFiles: ['test/setup.ts'],
  },
});
