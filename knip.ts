import { type KnipConfig } from 'knip';

const config: KnipConfig = {
  entry: ['scripts/*.mjs', '**/*.spec.{ts,tsx}'],
  project: ['src/**/*.{ts,tsx}', 'web/src/**/*.{ts,tsx}', 'lint/**/*.js', 'scripts/**/*.mjs'],
  ignoreExportsUsedInFile: true,
  // Ships with macOS.
  ignoreBinaries: ['pbcopy'],
};

export default config;
