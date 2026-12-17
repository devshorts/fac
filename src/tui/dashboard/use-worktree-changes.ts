import { isDeepStrictEqual } from 'node:util';
import { useEffect, useRef, useState } from 'react';

import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import type { TimerScheduler } from '../../env/timer-scheduler.js';
import type { WorktreeChanges } from '../../git/git-service.js';

import { errorMessage, FactoryError } from '../../engine/errors.js';
import { changeSizeKey } from '../../views/change-size.js';
import { ReadPoll } from './read-poll.js';

/** How long the selection rests on a task before its changes are read, in milliseconds. */
export const CHANGES_REST_MS = 150;

/** How long after a read the changes of a running task are read again, in milliseconds. */
export const CHANGES_POLL_MS = 3000;

export type WorktreeChangesRead =
  | { readonly kind: 'failed' }
  | { readonly kind: 'no-worktree' }
  | { readonly kind: 'read'; readonly changes: WorktreeChanges };

export interface WorktreeChangesOptions {
  readonly app: Pick<FactoryAppApi, 'worktreeChanges'>;
  /** The open task, else the selected one. */
  readonly view: TaskView | undefined;
  /** A new value reads the task again at once. */
  readonly refresh: number;
  readonly timers: TimerScheduler;
  /** Receives errors other than FactoryError, which only reads as failed. */
  readonly onError: (message: string) => void;
}

/**
 * The last read of the task's changed files; undefined before the first one. Reads in the background: once the selection
 * rests on a task, at once when one of its runs ends, it starts or stops running or `refresh` changes, and every
 * CHANGES_POLL_MS while it runs. A read that finds no difference, the content of uncommitted files included, returns the
 * same object as the one before.
 */
export function useWorktreeChanges({
  app,
  view,
  refresh,
  timers,
  onError,
}: WorktreeChangesOptions): WorktreeChangesRead | undefined {
  const [reads, setReads] = useState<ReadonlyMap<string, WorktreeChangesRead>>(new Map());
  const started = useRef(0);
  const inFlight = useRef(0);
  /** Start number of the newest finished read per task, so a slow older read cannot replace a newer one. */
  const newest = useRef(new Map<string, number>());
  const lastTaskId = useRef<string | undefined>(undefined);
  const taskId = view?.task.id;
  const running = view?.task.status === 'running';
  const readKey = view === undefined ? undefined : changeSizeKey(view);

  useEffect(() => {
    const reselected = lastTaskId.current !== taskId;
    lastTaskId.current = taskId;
    if (taskId === undefined) {
      return undefined;
    }

    const reportError = withoutRepeats(onError);

    const readAgain = async () => {
      started.current += 1;
      const order = started.current;
      inFlight.current += 1;
      const read = await readChanges(app, taskId, reportError);
      inFlight.current -= 1;

      if (order > (newest.current.get(taskId) ?? 0)) {
        newest.current.set(taskId, order);
        setReads(current => withRead(current, taskId, read));
      }
    };

    const poll = new ReadPoll({
      timers,
      read: readAgain,
      repeatMs: running ? CHANGES_POLL_MS : undefined,
      busy: () => inFlight.current > 0,
    });

    poll.start(reselected ? CHANGES_REST_MS : 0);

    return () => {
      poll.stop();
    };
  }, [app, taskId, running, readKey, refresh, timers, onError]);

  return taskId === undefined ? undefined : reads.get(taskId);
}

/** Drops a message equal to the one before, so a poll that keeps failing does not cover newer status lines. */
function withoutRepeats(report: (message: string) => void): (message: string) => void {
  let last: string | undefined;

  return message => {
    if (message !== last) {
      last = message;
      report(message);
    }
  };
}

/** The same map when the read equals the known one, so React renders nothing. */
function withRead(
  reads: ReadonlyMap<string, WorktreeChangesRead>,
  taskId: string,
  read: WorktreeChangesRead
): ReadonlyMap<string, WorktreeChangesRead> {
  return isDeepStrictEqual(reads.get(taskId), read) ? reads : new Map(reads).set(taskId, read);
}

async function readChanges(
  app: Pick<FactoryAppApi, 'worktreeChanges'>,
  taskId: string,
  onError: (message: string) => void
): Promise<WorktreeChangesRead> {
  try {
    const changes = await app.worktreeChanges(taskId);

    return changes === undefined ? { kind: 'no-worktree' } : { kind: 'read', changes };
  } catch (error) {
    if (!(error instanceof FactoryError)) {
      onError(errorMessage(error));
    }

    return { kind: 'failed' };
  }
}
