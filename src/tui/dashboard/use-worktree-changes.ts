import { useEffect, useRef, useState } from 'react';

import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import type { TimerScheduler } from '../../env/timer-scheduler.js';
import type { WorktreeChanges } from '../../git/git-service.js';

import { errorMessage, FactoryError } from '../../engine/errors.js';
import { changeSizeKey } from '../../views/change-size.js';

/** How long the selection rests on a task before its changes are read, in milliseconds. */
export const CHANGES_REST_MS = 150;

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

interface NumberedRead {
  /** Reads are numbered in start order, so a slow older read cannot replace a newer one. */
  readonly order: number;
  readonly read: WorktreeChangesRead;
}

/**
 * The last read of the task's changed files; undefined before the first one. Reads in the background: once the selection
 * rests on a task, and at once when one of its runs ends or `refresh` changes.
 */
export function useWorktreeChanges({
  app,
  view,
  refresh,
  timers,
  onError,
}: WorktreeChangesOptions): WorktreeChangesRead | undefined {
  const [reads, setReads] = useState<ReadonlyMap<string, NumberedRead>>(new Map());
  const started = useRef(0);
  const lastTaskId = useRef<string | undefined>(undefined);
  const taskId = view?.task.id;
  const readKey = view === undefined ? undefined : changeSizeKey(view);

  useEffect(() => {
    const reselected = lastTaskId.current !== taskId;
    lastTaskId.current = taskId;
    if (taskId === undefined) {
      return undefined;
    }

    const readAgain = async () => {
      started.current += 1;
      const order = started.current;
      const read = await readChanges(app, taskId, onError);
      setReads(current => withRead(current, taskId, { order, read }));
    };

    if (!reselected) {
      void readAgain();

      return undefined;
    }
    const timer = timers.schedule(CHANGES_REST_MS, () => void readAgain());

    return () => {
      timer.cancel();
    };
  }, [app, taskId, readKey, refresh, timers, onError]);

  return taskId === undefined ? undefined : reads.get(taskId)?.read;
}

function withRead(
  reads: ReadonlyMap<string, NumberedRead>,
  taskId: string,
  read: NumberedRead
): ReadonlyMap<string, NumberedRead> {
  const known = reads.get(taskId);
  if (known !== undefined && known.order > read.order) {
    return reads;
  }

  return new Map(reads).set(taskId, read);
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
