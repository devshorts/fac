import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

import { rootedFactoryTrigger } from './src/testing/factory-trigger.js';

export default defineConfig({
  test: {
    // Many specs run real git and processes. While other suites share the machine, one workflow can take over 20 s and one
    // repo set up in a hook over 10 s.
    testTimeout: 60000,
    hookTimeout: 60000,
    sequence: { shuffle: true },
    globalSetup: ['src/testing/suite-temp-root.global-setup.ts'],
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
    env: { FORCE_COLOR: '3' },
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['src/**/*.spec.ts', 'src/**/*.spec.tsx', 'scripts/**/*.spec.ts'],
          exclude: [...configDefaults.exclude, 'src/**/*.live.spec.ts'],
        },
      },
      {
        extends: true,
        plugins: [react()],
        test: {
          name: 'web',
          include: ['web/src/**/*.spec.ts', 'web/src/**/*.spec.tsx'],
          environment: 'jsdom',
          setupFiles: ['web/src/testing/setup.ts'],
        },
      },
    ],
  },
});
