import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts', 'src/**/*.spec.tsx'],
    exclude: [...configDefaults.exclude, 'src/**/*.live.spec.ts'],
    testTimeout: 20000,
    env: { FORCE_COLOR: '3' },
  },
});
