import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import { SuiteTempRoot } from './suite-temp-root.js';

const RUN_PID = 100;
const LIVE_PID = 200;
const DEAD_PID = 300;

/** A parent folder whose runs are alive or dead as the test says. */
class TempParent {
  readonly dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fac-temp-parent-')));

  constructor(private readonly livePids: ReadonlySet<number>) {
    onTestFinished(() => {
      fs.rmSync(this.dir, { recursive: true, force: true });
    });
  }

  createRoot(): SuiteTempRoot {
    return SuiteTempRoot.create({ parent: this.dir, pid: RUN_PID, isPidAlive: pid => this.livePids.has(pid) });
  }

  entries(): string[] {
    return fs.readdirSync(this.dir).sort();
  }

  folder(name: string): string {
    const folder = path.join(this.dir, name);
    fs.mkdirSync(path.join(folder, 'nested'), { recursive: true });

    return folder;
  }
}

describe('SuiteTempRoot', () => {
  it('removes the root and everything written under it', () => {
    const parent = new TempParent(new Set([RUN_PID]));
    const root = parent.createRoot();
    fs.mkdirSync(path.join(root.dir, 'fac-repo-abc', '.git'), { recursive: true });

    root.remove();

    expect(parent.entries()).toEqual([]);
  });

  it('names the root for the run, so a later run can tell whether it is still going', () => {
    const parent = new TempParent(new Set([RUN_PID]));

    const root = parent.createRoot();

    expect(path.basename(root.dir)).toMatch(new RegExp(`^fac-suite-${RUN_PID}-`));
  });

  it('removes roots of runs that died and keeps roots of live runs and unrelated folders', () => {
    const parent = new TempParent(new Set([RUN_PID, LIVE_PID]));
    parent.folder(`fac-suite-${DEAD_PID}-aaaaaa`);
    const live = path.basename(parent.folder(`fac-suite-${LIVE_PID}-bbbbbb`));
    const unrelated = path.basename(parent.folder('fac-repo-cccccc'));

    const root = parent.createRoot();

    expect(parent.entries()).toEqual([live, path.basename(root.dir), unrelated].sort());
  });
});
