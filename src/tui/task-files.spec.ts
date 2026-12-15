import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { listTaskFiles, readTaskFileLines } from './task-files.js';

describe('task files', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-task-files-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('orders known files first, then the rest by name', () => {
    ['ci.md', 'zeta.md', 'brief.md', 'alpha.md', 'plan.md', 'state.yaml'].forEach((name) => {
      fs.writeFileSync(path.join(dir, name), 'x');
    });

    expect(listTaskFiles(dir)).toEqual(['brief.md', 'plan.md', 'ci.md', 'alpha.md', 'zeta.md']);
  });

  it('reads lines, dropping one trailing newline and handling CRLF', () => {
    fs.writeFileSync(path.join(dir, 'plan.md'), 'one\r\ntwo\n\n');

    expect(readTaskFileLines(dir, 'plan.md')).toEqual(['one', 'two', '']);
  });

  it('reads a missing file as no lines', () => {
    expect(readTaskFileLines(dir, 'missing.md')).toEqual([]);
  });
});
