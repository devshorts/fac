import { useEffect, useRef, useState } from 'react';

import type { FactoryAppApi, TaskView } from '../../engine/engine-contracts.js';
import type { TimerScheduler } from '../../env/timer-scheduler.js';

import { errorMessage, FactoryError } from '../../engine/errors.js';
import { type ChangeSize, changeSizeKey, summarizeChanges } from '../../views/change-size.js';

/** How long the selection rests on a task before its change size is read, in milliseconds. */
export const CHANGE_SIZE_REST_MS = 150;

export interface ChangeSizeOptions {
  readonly app: Pick<FactoryAppApi, 'worktreeChanges'>;
  /** The selected task. */
  readonly view: TaskView | undefined;
  /** A new value reads the selected task again at once. */
  readonly refresh: number;
  readonly timers: TimerScheduler;
  /** Receives errors other than FactoryError, which only reads as an unknown size. */
  readonly onError: (message: string) => void;
}

interface SizeRead {
  /** Reads are numbered in start order, so a slow older read cannot replace a newer one. */
  readonly order: number;
  readonly size: ChangeSize | undefined;
}

/**
 * The selected task's last known change size; undefined while unknown. Reads in the background: once the selection
 * rests on a task, and at once when one of its runs ends or `refresh` changes.
 */
export function useChangeSize({ app, view, refresh, timers, onError }: ChangeSizeOptions): ChangeSize | undefined {
  const [reads, setReads] = useState<ReadonlyMap<string, SizeRead>>(new Map());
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

    const read = async () => {
      started.current += 1;
      const order = started.current;
      const size = await readChangeSize(app, taskId, onError);
      setReads(current => withRead(current, taskId, { order, size }));
    };

    if (!reselected) {
      void read();

      return undefined;
    }
    const timer = timers.schedule(CHANGE_SIZE_REST_MS, () => void read());

    return () => {
      timer.cancel();
    };
  }, [app, taskId, readKey, refresh, timers, onError]);

  return taskId === undefined ? undefined : reads.get(taskId)?.size;
}

function withRead(reads: ReadonlyMap<string, SizeRead>, taskId: string, read: SizeRead): ReadonlyMap<string, SizeRead> {
  const known = reads.get(taskId);
  if (known !== undefined && known.order > read.order) {
    return reads;
  }

  return new Map(reads).set(taskId, read);
}

async function readChangeSize(
  app: Pick<FactoryAppApi, 'worktreeChanges'>,
  taskId: string,
  onError: (message: string) => void
): Promise<ChangeSize | undefined> {
  try {
    const changes = await app.worktreeChanges(taskId);

    return changes === undefined ? undefined : summarizeChanges(changes);
  } catch (error) {
    if (!(error instanceof FactoryError)) {
      onError(errorMessage(error));
    }

    return undefined;
  }
}
