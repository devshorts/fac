#!/usr/bin/env node
// Runs after `pnpm install`: node-pty's macOS prebuilds can ship spawn-helper without its exec bit, which makes
// every pty spawn fail with `posix_spawnp failed`. Restores the bit on each spawn-helper node-pty ships or builds.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const packageDir = path.dirname(require.resolve('node-pty/package.json'));
const helperDirs = [path.join(packageDir, 'build', 'Release')];
const prebuildsDir = path.join(packageDir, 'prebuilds');

if (fs.existsSync(prebuildsDir)) {
  for (const platform of fs.readdirSync(prebuildsDir)) {
    helperDirs.push(path.join(prebuildsDir, platform));
  }
}

for (const dir of helperDirs) {
  const helper = path.join(dir, 'spawn-helper');

  if (fs.existsSync(helper)) {
    fs.chmodSync(helper, 0o755);
  }
}
