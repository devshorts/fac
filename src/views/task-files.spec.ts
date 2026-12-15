import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DECISIONS_FILE,
  TASK_FILE_ORDER,
  linesOfTaskFile,
  listTaskFiles,
  readTaskFile,
  readTaskFileLines,
  readTaskFiles,
} from './task-files.js';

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

  it('names the decisions file and lists the brief first in tab order', () => {
    expect({ decisions: DECISIONS_FILE, first: TASK_FILE_ORDER[0] }).toEqual({
      decisions: 'decisions.md',
      first: 'brief.md',
    });
  });

  it('reads every task file once, in tab order', () => {
    fs.writeFileSync(path.join(dir, 'plan.md'), 'step\n');
    fs.writeFileSync(path.join(dir, 'brief.md'), 'goal\n');

    const files = readTaskFiles(dir);

    expect(files).toEqual([
      { name: 'brief.md', lines: ['goal'] },
      { name: 'plan.md', lines: ['step'] },
    ]);
    expect([linesOfTaskFile(files, 'plan.md'), linesOfTaskFile(files, 'missing.md')]).toEqual([['step'], []]);
  });

  it('reads a missing file as no lines', () => {
    expect(readTaskFileLines(dir, 'missing.md')).toEqual([]);
  });

  it('reads a file whole, or undefined when it is missing', () => {
    fs.writeFileSync(path.join(dir, 'gate.json'), '{"a":1}\n');

    expect(readTaskFile(dir, 'gate.json')).toBe('{"a":1}\n');
    expect(readTaskFile(dir, 'missing.json')).toBeUndefined();
  });
});
