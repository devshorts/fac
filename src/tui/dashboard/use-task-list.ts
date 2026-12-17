import { useCallback, useMemo, useState } from 'react';

import type { TaskView } from '../../engine/engine-contracts.js';

import { dashboardRows } from '../../views/task-order.js';
import { filterRows } from './task-filter.js';
import { flatListContent, graphListContent, type TaskListContent, type TaskListMode } from './task-list-content.js';

interface FoldControl {
  readonly toggleFold: (taskId: string) => void;
  /** Expands everything while a task is hidden, else collapses every task that can hide others. */
  readonly toggleAllFolds: () => void;
  /** Expands every collapsed task that hides taskId, nested ones too. Does nothing in flat mode. */
  readonly reveal: (taskId: string) => void;
}

export interface TaskListControl extends FoldControl {
  readonly mode: TaskListMode;
  /** Flat while a search is active, whatever the mode: a graph of the matches alone would draw wrong lines. */
  readonly content: TaskListContent;
  /** The content another search text would give. */
  readonly contentFor: (search: string) => TaskListContent;
  readonly toggleMode: () => void;
}

/** Tasks whose parts carry on, so a part says where it came from. */
function doneTaskIds(views: readonly TaskView[]): ReadonlySet<string> {
  return new Set(
    views.filter(({ task }) => task.status === 'done' || task.status === 'split').map(view => view.task.id)
  );
}

function toggled(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  return ids.has(id) ? new Set([...ids].filter(other => other !== id)) : new Set([...ids, id]);
}

/** The dashboard's task list, flat at first with nothing collapsed. `search` is trimmed text; empty for none. */
export function useTaskList(
  views: readonly TaskView[],
  filter: { readonly showAll: boolean; readonly search: string }
): TaskListControl {
  const { showAll, search } = filter;
  const [mode, setMode] = useState<TaskListMode>('flat');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const graphContent = useMemo(
    () => (mode === 'graph' ? graphListContent(dashboardRows(views, true), doneTaskIds(views), collapsed) : undefined),
    [views, mode, collapsed]
  );

  const contentFor = useCallback(
    (text: string) =>
      graphContent !== undefined && text === ''
        ? graphContent
        : flatListContent(filterRows(dashboardRows(views, showAll), text)),
    [graphContent, views, showAll]
  );

  const content = useMemo(() => contentFor(search), [contentFor, search]);

  const toggleMode = useCallback(() => {
    setMode(current => (current === 'flat' ? 'graph' : 'flat'));
  }, []);

  const toggleFold = (taskId: string) => {
    setCollapsed(current => toggled(current, taskId));
  };

  const graph = graphContent?.graph;

  const toggleAllFolds = () => {
    if (graph !== undefined) {
      setCollapsed(new Set(graph.hiddenUnder.size > 0 ? [] : graph.folds.keys()));
    }
  };

  const reveal = (taskId: string) => {
    if (graph?.hiddenUnder.has(taskId) === true) {
      setCollapsed(current => new Set([...current].filter(root => graph.folds.get(root)?.includes(taskId) !== true)));
    }
  };

  return { mode, content, contentFor, toggleMode, toggleFold, toggleAllFolds, reveal };
}
