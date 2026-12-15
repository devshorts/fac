#!/usr/bin/env node
// Runs after `pnpm build`: starts the built `fac web` in a temp repo, fetches the page and every asset it
// references, stops it with SIGINT, and checks it exits 0 and removes .factory/web.json. Exits 1 on any failure.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const START_TIMEOUT_MS = 15_000;
const EXIT_TIMEOUT_MS = 5_000;

class CheckFailure extends Error {}

function makeRepo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-web-assets-')));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync(process.execPath, [CLI, 'init'], { cwd: dir, stdio: 'ignore' });

  return dir;
}

function waitForUrl(child) {
  return new Promise((resolve, reject) => {
    let output = '';

    const timer = setTimeout(
      () => reject(new CheckFailure(`no URL within ${START_TIMEOUT_MS} ms: ${output}`)),
      START_TIMEOUT_MS
    );

    child.stdout.on('data', chunk => {
      output += chunk;
      const match = /^Dashboard: (http:\/\/127\.0\.0\.1:\d+\/)$/m.exec(output);
      if (match !== null) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });

    child.on('exit', code => reject(new CheckFailure(`fac web exited early with ${code}: ${output}`)));
  });
}

function waitForExit(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new CheckFailure(`fac web still running ${EXIT_TIMEOUT_MS} ms after SIGINT`)),
      EXIT_TIMEOUT_MS
    );

    child.on('exit', code => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

async function fetchOk(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new CheckFailure(`GET ${url} answered ${response.status}`);
  }

  return response.text();
}

async function checkPage(url) {
  const html = await fetchOk(url);
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1]);
  if (assets.length === 0) {
    throw new CheckFailure('the page references no /assets/ files');
  }

  for (const asset of assets) {
    await fetchOk(new URL(asset, url));
  }
  await fetchOk(new URL('/api/dashboard', url));

  return assets.length;
}

async function main() {
  const repo = makeRepo();
  const child = spawn(process.execPath, [CLI, 'web', '--no-open'], { cwd: repo, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const url = await waitForUrl(child);
    const assetCount = await checkPage(url);
    const exited = waitForExit(child);
    child.kill('SIGINT');
    const code = await exited;
    if (code !== 0) {
      throw new CheckFailure(`fac web exited with ${code} after SIGINT`);
    }
    if (fs.existsSync(path.join(repo, '.factory', 'web.json'))) {
      throw new CheckFailure('.factory/web.json left behind');
    }
    console.log(`check-web-assets: served ${url} with ${assetCount} assets; clean exit`);
  } finally {
    if (child.exitCode === null) {
      child.kill('SIGKILL');
    }
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(`check-web-assets: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
