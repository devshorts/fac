import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import { readTextOrEmpty } from './read-text.js';

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-read-text-'));

  onTestFinished(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return dir;
}

describe('readTextOrEmpty', () => {
  it('returns the contents of a file', () => {
    const file = path.join(tempDir(), 'a.txt');
    fs.writeFileSync(file, 'caf\u00e9\n', 'utf8');

    expect(readTextOrEmpty(file)).toBe('caf\u00e9\n');
  });

  it("returns '' for a missing file", () => {
    expect(readTextOrEmpty(path.join(tempDir(), 'missing.txt'))).toBe('');
  });

  it("returns '' for a path it cannot read as a file", () => {
    expect(readTextOrEmpty(tempDir())).toBe('');
  });
});
