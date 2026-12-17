import { useCallback, useMemo, useState } from 'react';

import type { TaskView } from '../../engine/engine-contracts.js';

import { dashboardRows } from '../../views/task-order.js';
import { filterRows } from './task-filter.js';
import { flatListContent, graphListContent, type TaskListContent, type TaskListMode } from './task-list-content.js';

export interface TaskListControl {
  readonly mode: TaskListMode;
  /** Flat while a search is active, whatever the mode: a graph of the matches alone would draw wrong lines. */
  readonly content: TaskListContent;
  /** The content another search text would give. */
  readonly contentFor: (search: string) => TaskListContent;
  readonly toggleMode: () => void;
}

function doneTaskIds(views: readonly TaskView[]): ReadonlySet<string> {
  return new Set(views.filter(view => view.task.status === 'done').map(view => view.task.id));
}

/** The dashboard's task list, flat at first. `search` is trimmed text; empty for none. */
export function useTaskList(
  views: readonly TaskView[],
  filter: { readonly showAll: boolean; readonly search: string }
): TaskListControl {
  const { showAll, search } = filter;
  const [mode, setMode] = useState<TaskListMode>('flat');

  const contentFor = useCallback(
    (text: string) =>
      mode === 'graph' && text === ''
        ? graphListContent(dashboardRows(views, true), doneTaskIds(views))
        : flatListContent(filterRows(dashboardRows(views, showAll), text)),
    [views, showAll, mode]
  );

  const content = useMemo(() => contentFor(search), [contentFor, search]);

  const toggleMode = useCallback(() => {
    setMode(current => (current === 'flat' ? 'graph' : 'flat'));
  }, []);

  return { mode, content, contentFor, toggleMode };
}
