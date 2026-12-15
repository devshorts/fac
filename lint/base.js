import eslint from '@eslint/js';
import stylistic from '@stylistic/eslint-plugin';
import vitest from '@vitest/eslint-plugin';
import prettierConfig from 'eslint-config-prettier';
import perfectionist from 'eslint-plugin-perfectionist';
import promise from 'eslint-plugin-promise';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

import { baseRestrictedSyntax, timeRestrictedProperties } from './restrictions.js';
import { testIsolationPlugin } from './test-isolation.js';

const specs = ['**/*.spec.{ts,tsx}'];

const testCode = [...specs, '**/testing/**'];

export const baseConfig = defineConfig([
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
      prettierConfig,
    ],
    plugins: { '@stylistic': stylistic, perfectionist, promise },
    rules: {
      '@typescript-eslint/array-type': 'off',
      '@typescript-eslint/consistent-type-definitions': 'off',
      '@typescript-eslint/non-nullable-type-assertion-style': 'off',
      '@typescript-eslint/prefer-nullish-coalescing': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/naming-convention': ['error', { selector: 'enumMember', format: ['PascalCase'] }],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/prefer-readonly': 'error',
      'arrow-body-style': ['error', 'as-needed'],
      curly: ['error', 'all'],
      eqeqeq: ['error', 'smart'],
      'no-console': 'error',
      'no-nested-ternary': 'error',
      'object-shorthand': ['error', 'always'],
      'no-restricted-syntax': ['error', ...baseRestrictedSyntax],
      'no-restricted-properties': ['error', ...timeRestrictedProperties],
      'promise/no-return-wrap': 'error',
      'perfectionist/sort-imports': ['error', { type: 'natural' }],
      'perfectionist/sort-named-imports': ['error', { type: 'natural' }],
      'perfectionist/sort-classes': ['error', { type: 'natural' }],
      'perfectionist/sort-enums': ['error', { type: 'natural' }],
      'perfectionist/sort-union-types': ['error', { type: 'natural', groups: ['unknown', 'nullish'] }],
      '@stylistic/quotes': ['error', 'single', { avoidEscape: true }],
      '@stylistic/lines-between-class-members': [
        'error',
        { enforce: [{ blankLine: 'always', prev: 'method', next: '*' }] },
      ],
      '@stylistic/padding-line-between-statements': [
        'error',
        {
          blankLine: 'always',
          prev: ['function', 'try', 'multiline-const', 'multiline-expression', 'multiline-let', 'multiline-var'],
          next: ['*'],
        },
        {
          blankLine: 'always',
          prev: ['*'],
          next: [
            'multiline-const',
            'multiline-expression',
            'multiline-let',
            'multiline-var',
            'return',
            'for',
            'function',
          ],
        },
        { blankLine: 'never', prev: 'function-overload', next: 'function' },
      ],
    },
  },
  { files: ['**/*.{js,mjs}'], extends: [tseslint.configs.disableTypeChecked] },
  { files: ['**/*.{ts,tsx}'], extends: [reactHooks.configs.flat.recommended] },
  {
    files: testCode,
    plugins: { vitest },
    settings: { vitest: { typecheck: true } },
    rules: {
      ...vitest.configs.recommended.rules,
      'vitest/consistent-test-it': ['error', { fn: 'it', withinDescribe: 'it' }],
      'vitest/expect-expect': ['error', { assertFunctionNames: ['expect', 'expectTypeOf'] }],
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  {
    files: specs,
    plugins: { 'test-isolation': testIsolationPlugin },
    rules: { 'test-isolation/no-shared-test-state': 'error' },
  },
  {
    files: testCode,
    plugins: { 'test-isolation': testIsolationPlugin },
    rules: { 'test-isolation/no-sleep': 'error' },
  },
]);
