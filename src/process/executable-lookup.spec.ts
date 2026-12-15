import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { findOnPath, isExecutableFile } from './executable-lookup.js';

describe('executable lookup', () => {
  const dirs: string[] = [];

  afterEach(() => {
    dirs.splice(0).forEach(dir => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
  });

  function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-lookup-'));
    dirs.push(dir);

    return dir;
  }

  function writeFile(dir: string, name: string, mode: number): string {
    const file = path.join(dir, name);
    fs.writeFileSync(file, '#!/bin/sh\n', { mode });

    return file;
  }

  it('accepts an executable regular file only', () => {
    const dir = tempDir();
    const executable = writeFile(dir, 'tool', 0o755);
    const plain = writeFile(dir, 'plain', 0o644);

    expect(isExecutableFile(executable)).toBe(true);
    expect(isExecutableFile(plain)).toBe(false);
    expect(isExecutableFile(dir)).toBe(false);
    expect(isExecutableFile(path.join(dir, 'missing'))).toBe(false);
  });

  it('returns the first executable match across PATH dirs', () => {
    const first = tempDir();
    const second = tempDir();
    writeFile(first, 'tool', 0o755);
    writeFile(second, 'tool', 0o755);

    expect(findOnPath('tool', [first, second].join(path.delimiter))).toBe(path.join(first, 'tool'));
  });

  it('skips a non-executable file and a directory named like the binary', () => {
    const plain = tempDir();
    const directory = tempDir();
    const bin = tempDir();
    writeFile(plain, 'tool', 0o644);
    fs.mkdirSync(path.join(directory, 'tool'));
    writeFile(bin, 'tool', 0o755);

    expect(findOnPath('tool', [plain, directory, bin].join(path.delimiter))).toBe(path.join(bin, 'tool'));
  });

  it('ignores empty PATH segments', () => {
    const bin = tempDir();
    writeFile(bin, 'tool', 0o755);

    expect(findOnPath('tool', ['', bin, ''].join(path.delimiter))).toBe(path.join(bin, 'tool'));
  });

  it('returns undefined when nothing matches', () => {
    expect(findOnPath('tool', tempDir())).toBeUndefined();
    expect(findOnPath('tool', '')).toBeUndefined();
  });
});
