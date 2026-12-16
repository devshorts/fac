import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type WebRecord, WebRecordFile } from './web-record-file.js';

const RECORD: WebRecord = { url: 'http://127.0.0.1:52314/', pid: 4242, startedAt: '2026-01-01T00:00:00.000Z' };

describe('WebRecordFile', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-web-record-'));
    file = path.join(dir, 'web.json');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads back a record whose pid is alive', () => {
    const records = new WebRecordFile(file, () => true);

    records.write(RECORD);

    expect(records.readLive()).toEqual(RECORD);
    expect(fs.readdirSync(dir)).toEqual(['web.json']);
  });

  it('ignores a missing file, an unparseable file and a dead pid', () => {
    expect(new WebRecordFile(file, () => true).readLive()).toBeUndefined();

    fs.writeFileSync(file, '{not json');
    expect(new WebRecordFile(file, () => true).readLive()).toBeUndefined();

    fs.writeFileSync(file, JSON.stringify({ ...RECORD, extra: 1 }));
    expect(new WebRecordFile(file, () => true).readLive()).toBeUndefined();

    new WebRecordFile(file, () => true).write(RECORD);
    expect(new WebRecordFile(file, () => false).readLive()).toBeUndefined();
  });

  it('removes the file only when it names the given pid', () => {
    const records = new WebRecordFile(file, () => true);
    records.write(RECORD);

    records.removeIf(RECORD.pid + 1);
    expect(fs.existsSync(file)).toBe(true);

    records.removeIf(RECORD.pid);
    expect(fs.existsSync(file)).toBe(false);

    expect(() => {
      records.removeIf(RECORD.pid);
    }).not.toThrow();
  });
});
