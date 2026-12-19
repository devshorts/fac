import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../../engine/errors.js';
import { writeFileUnder } from './file-writer.js';

describe('writeFileUnder', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-file-writer-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('resolves a relative path against cwd, creates parent directories and returns the absolute path', () => {
    const written = writeFileUnder(root, 'out/deep/graph.svg', '<svg/>');

    expect(written).toBe(path.join(root, 'out', 'deep', 'graph.svg'));
    expect(fs.readFileSync(written, 'utf8')).toBe('<svg/>');
  });

  it('wraps a write failure in a FactoryError naming the file', () => {
    fs.writeFileSync(path.join(root, 'blocker'), '');

    const write = () => writeFileUnder(root, 'blocker/graph.svg', '<svg/>');

    expect(write).toThrow(FactoryError);
    expect(write).toThrow(/Could not write blocker\/graph\.svg/);
  });
});
