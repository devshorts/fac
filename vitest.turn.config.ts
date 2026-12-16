import { defineConfig } from 'vitest/config';

import base from './vitest.config.js';

// Spread rather than mergeConfig: mergeConfig concatenates the projects array.
export default defineConfig({
  ...base,
  test: { ...base.test, globalSetup: ['src/testing/suite-turn.global-setup.ts'] },
});
