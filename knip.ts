import { type KnipConfig } from 'knip';

const config: KnipConfig = {
  // Not '**/*.spec.*': that also matches the checkouts in .factory/worktrees.
  entry: ['scripts/*.mjs', '{src,web/src}/**/*.spec.{ts,tsx}'],
  project: ['src/**/*.{ts,tsx}', 'web/src/**/*.{ts,tsx}', 'lint/**/*.js', 'scripts/**/*.mjs'],
  // Their hidden specs import from the checkout they are copied into.
  ignore: ['evals/**'],
  ignoreExportsUsedInFile: true,
  // Ships with macOS.
  ignoreBinaries: ['pbcopy'],
};

export default config;
