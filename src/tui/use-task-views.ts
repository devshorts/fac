import { useCallback, useEffect, useState } from 'react';

import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';

import { errorMessage } from '../engine/errors.js';

export interface TaskViewsPoll {
  readonly views: readonly TaskView[];
  /** Counts refreshes, so readers of files and logs re-read even when no task changed. */
  readonly tick: number;
  readonly refresh: () => void;
}

/** Polls app.listTasks every `pollMs`; a failed read goes to `onError`. */
export function useTaskViews(app: FactoryAppApi, pollMs: number, onError: (message: string) => void): TaskViewsPoll {
  const [state, setState] = useState<{ views: TaskView[]; tick: number }>({ views: [], tick: 0 });

  const refresh = useCallback(() => {
    try {
      const views = app.listTasks();
      setState(current => ({ views, tick: current.tick + 1 }));
    } catch (error) {
      onError(errorMessage(error));
    }
  }, [app, onError]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a failed first read calls onError, which must not run during render
    refresh();
    const timer = setInterval(refresh, pollMs);

    return () => {
      clearInterval(timer);
    };
  }, [refresh, pollMs]);

  return { ...state, refresh };
}
