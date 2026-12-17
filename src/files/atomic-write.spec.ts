import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import { CountingIdEnv } from '../testing/counting-id-env.js';
import { writeFileAtomically } from './atomic-write.js';

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-atomic-write-'));

  onTestFinished(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return dir;
}

describe('writeFileAtomically', () => {
  it('creates the directory and replaces the file, and leaves no temp file', () => {
    const dir = path.join(tempDir(), 'new', 'dir');
    const file = path.join(dir, 'a.txt');

    writeFileAtomically(file, 'one', new CountingIdEnv());
    writeFileAtomically(file, 'two', new CountingIdEnv());

    expect(fs.readFileSync(file, 'utf8')).toBe('two');
    expect(fs.readdirSync(dir)).toEqual(['a.txt']);
  });

  it('writes through a symlink', () => {
    const dir = tempDir();
    const target = path.join(dir, 'target.txt');
    const link = path.join(dir, 'link.txt');
    fs.writeFileSync(target, 'one');
    fs.symlinkSync(target, link);

    writeFileAtomically(link, 'two', new CountingIdEnv());

    expect(fs.readlinkSync(link)).toBe(target);
    expect(fs.readFileSync(target, 'utf8')).toBe('two');
  });

  it('keeps the permissions of the file it replaces', () => {
    const file = path.join(tempDir(), 'private.txt');
    fs.writeFileSync(file, 'one', { mode: 0o600 });

    writeFileAtomically(file, 'two', new CountingIdEnv());

    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('leaves no temp file when it cannot replace the file', () => {
    const dir = tempDir();
    const blocked = path.join(dir, 'blocked');
    fs.mkdirSync(blocked);

    expect(() => {
      writeFileAtomically(blocked, 'one', new CountingIdEnv());
    }).toThrow(/EISDIR|ENOTEMPTY|EEXIST|EPERM/);

    expect(fs.readdirSync(dir)).toEqual(['blocked']);
  });
});
