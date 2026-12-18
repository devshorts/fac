import { defineConfig } from 'vitest/config';

// Standalone rather than mergeConfig over vitest.config.ts: mergeConfig concatenates include arrays.
export default defineConfig({
  test: {
    include: ['src/**/*.live.spec.ts'],
    globalSetup: ['src/testing/suite-temp-root.global-setup.ts'],
    /** ms; real model calls take tens of seconds. */
    testTimeout: 300_000,
    /** ms */
    hookTimeout: 60_000,
    /** One CLI session at a time keeps cost and rate limits predictable. */
    fileParallelism: false,
  },
});
