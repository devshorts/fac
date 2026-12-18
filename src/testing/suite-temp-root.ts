import fs from 'node:fs';
import path from 'node:path';

import type { PidProbe } from '../tasks/pid-lock-file.js';

const PREFIX = 'fac-suite-';
const OWNER_PID = new RegExp(`^${PREFIX}(\\d+)-[^.]+$`);

export interface SuiteTempRootInput {
  /** The folder the run's root goes in: the machine's temp folder before the run replaces it. */
  readonly parent: string;
  readonly pid: number;
  readonly isPidAlive: PidProbe;
}

/**
 * One temp folder per test run. Specs and the processes they start write their temp files under it, so the run leaves
 * nothing behind when it ends, even where a spec skips its own cleanup. Roots of runs whose process died go when the
 * next run starts.
 */
export class SuiteTempRoot {
  private constructor(readonly dir: string) {}

  static create(input: SuiteTempRootInput): SuiteTempRoot {
    removeAbandonedRoots(input);

    return new SuiteTempRoot(fs.realpathSync(fs.mkdtempSync(path.join(input.parent, `${PREFIX}${input.pid}-`))));
  }

  remove(): void {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}

function removeAbandonedRoots({ parent, pid, isPidAlive }: SuiteTempRootInput): void {
  for (const name of fs.readdirSync(parent)) {
    const owner = ownerPid(name);

    if (owner !== undefined && !isPidAlive(owner)) {
      removeClaimed(path.join(parent, name), pid);
    }
  }
}

/** Runs that start together may find the same abandoned root; the rename lets only one of them delete it. */
function removeClaimed(root: string, pid: number): void {
  const claimed = `${root}.removing-${pid}`;

  try {
    fs.renameSync(root, claimed);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw error;
  }

  fs.rmSync(claimed, { recursive: true, force: true });
}

function ownerPid(name: string): number | undefined {
  const match = OWNER_PID.exec(name);

  return match?.[1] === undefined ? undefined : Number(match[1]);
}
