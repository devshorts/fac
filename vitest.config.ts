import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 20000,
    sequence: { shuffle: true },
    env: { FORCE_COLOR: '3' },
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['src/**/*.spec.ts', 'src/**/*.spec.tsx', 'scripts/**/*.spec.ts'],
          exclude: [...configDefaults.exclude, 'src/**/*.live.spec.ts'],
          // These specs run real git and processes. While other suites share the machine, one workflow can take over 20 s
          // and one repo set up in a hook over 10 s.
          testTimeout: 60000,
          hookTimeout: 60000,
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
