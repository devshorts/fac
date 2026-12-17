import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { RunLogReader } from './run-log-reader.js';

describe('RunLogReader', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-log-'));
    file = path.join(dir, 'run.jsonl');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads a missing file as empty', () => {
    const reader = new RunLogReader(file);

    expect(reader.readFrom(0)).toEqual({ lines: [], nextOffset: 0 });
    expect(reader.tail(5)).toEqual([]);
  });

  it('returns complete lines and holds a partial line until it is finished', () => {
    const reader = new RunLogReader(file);
    fs.writeFileSync(file, 'one\ntwo\nthr');

    const first = reader.readFrom(0);
    fs.appendFileSync(file, 'ee\n');
    const second = reader.readFrom(first.nextOffset);

    expect(first.lines).toEqual(['one', 'two']);
    expect(second.lines).toEqual(['three']);
    expect(reader.readFrom(second.nextOffset).lines).toEqual([]);
  });

  it('reads the first complete lines, however long', () => {
    const reader = new RunLogReader(file);
    const long = 'x'.repeat(200_000);

    expect(reader.head(2)).toEqual([]);

    fs.writeFileSync(file, long);
    expect(reader.head(2)).toEqual([]);

    fs.appendFileSync(file, '\nsecond\nthird\n');
    expect(reader.head(1)).toEqual([long]);
    expect(reader.head(2)).toEqual([long, 'second']);
  });

  it('tails the last lines and drops a line cut by the byte window', () => {
    fs.writeFileSync(file, 'alpha\nbravo\ncharlie\n');

    expect(new RunLogReader(file).tail(2)).toEqual(['bravo', 'charlie']);
    expect(new RunLogReader(file).tail(10, 10)).toEqual(['charlie']);
  });
});
