import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';

import { baseConfig } from './lint/base.js';
import { processArgvRestriction, processEnvRestriction, timeRestrictedProperties } from './lint/restrictions.js';

const tsconfigRootDir = import.meta.dirname;

export default defineConfig([
  globalIgnores(['**/dist/**', '**/coverage/**', '**/*.config.{js,ts}', 'knip.ts', '.factory/**']),
  baseConfig,
  { files: ['{lint,scripts}/**/*.{js,mjs}'], languageOptions: { globals: globals.node } },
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
    files: ['web/src/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
      // tsconfig.json leaves the specs out, so shipped code cannot use Node types.
      parserOptions: { project: ['web/tsconfig.spec.json'], tsconfigRootDir },
    },
  },
]);
