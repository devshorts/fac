import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';

import { baseConfig } from './lint/base.js';
import {
  parameterRestrictions,
  processArgvRestriction,
  processEnvRestriction,
  timeRestrictedProperties,
} from './lint/restrictions.js';

const tsconfigRootDir = import.meta.dirname;

export default defineConfig([
  globalIgnores(['**/dist/**', '**/coverage/**', '**/*.config.{js,ts}', 'knip.ts', '.factory/**']),
  baseConfig,
  { files: ['{lint,scripts}/**/*.{js,mjs}'], languageOptions: { globals: globals.node } },
  { files: ['scripts/**/*.mjs'], rules: { 'no-console': 'off' } },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.node, parserOptions: { projectService: true, tsconfigRootDir } },
    rules: {
      'no-restricted-properties': ['error', ...timeRestrictedProperties, processEnvRestriction, processArgvRestriction],
    },
  },
  {
    files: ['src/**/*.environment.ts'],
    rules: { 'no-restricted-properties': ['error', ...timeRestrictedProperties, processArgvRestriction] },
  },
  {
    files: ['src/cli.ts'],
    rules: { 'no-restricted-properties': ['error', ...timeRestrictedProperties, processEnvRestriction] },
  },
  {
    files: ['web/src/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
      // tsconfig.json leaves the specs out, so shipped code cannot use Node types.
      parserOptions: { project: ['web/tsconfig.spec.json'], tsconfigRootDir },
    },
  },
  {
    // The two places that read the clock; everything else gets it injected.
    files: ['src/env/runtime-env.ts', 'web/src/main.tsx'],
    rules: { 'no-restricted-syntax': ['error', ...parameterRestrictions] },
  },
]);
