import { configDefaults, defineConfig } from 'vitest/config';

import { rootedFactoryTrigger } from './src/testing/factory-trigger.js';
import base from './vitest.config.js';

// Spread rather than mergeConfig: mergeConfig concatenates the projects array.
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    globalSetup: ['src/testing/suite-turn.global-setup.ts'],
    // Specs read these from disk, so `--changed` cannot see them in the import graph; a change runs every spec.
    // CI runs every spec, which also covers src/architecture.spec.ts reading every source file.
    forceRerunTriggers: [
      ...configDefaults.forceRerunTriggers,
      rootedFactoryTrigger(import.meta.dirname),
      '**/defaults/**',
      '**/fixtures/**',
      '**/README.md',
      '**/.github/**',
    ],
  },
});
