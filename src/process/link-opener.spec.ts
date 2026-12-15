import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { systemLinkOpener } from './link-opener.js';

describe('systemLinkOpener', () => {
  const dirs: string[] = [];

  afterEach(() => {
    dirs.splice(0).forEach(dir => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
  });

  /** A PATH dir holding `name`, a script that appends its first argument to calls.txt and exits with `code`. */
  function recordingBin(name: string, code = 0): { binDir: string; calls: () => string[] } {
    const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-opener-'));
    dirs.push(binDir);
    const log = path.join(binDir, 'calls.txt');
    fs.writeFileSync(path.join(binDir, name), `#!/bin/sh\necho "$1" >> "${log}"\nexit ${code}\n`, { mode: 0o755 });

    return { binDir, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []) };
  }

  it('hands the URL to xdg-open outside macOS', () => {
    const { binDir, calls } = recordingBin('xdg-open');

    systemLinkOpener('linux', { PATH: binDir }).open('http://127.0.0.1:1234/');

    expect(calls()).toEqual(['http://127.0.0.1:1234/']);
  });

  it('hands the URL to open on macOS', () => {
    const { binDir, calls } = recordingBin('open');

    systemLinkOpener('darwin', { PATH: binDir }).open('https://example.com/');

    expect(calls()).toEqual(['https://example.com/']);
  });

  it('throws naming the program when it fails', () => {
    const { binDir } = recordingBin('xdg-open', 3);

    expect(() => {
      systemLinkOpener('linux', { PATH: binDir }).open('https://example.com/');
    }).toThrow('xdg-open failed: exit 3');
  });
});
