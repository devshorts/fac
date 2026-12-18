import type { TaskView } from '../../engine/engine-contracts.js';
import type { TaskListSort } from '../../views/task-sort.js';
import type { FlatListContent, GraphListContent, TaskListContent } from './task-list-content.js';

import { linkedTasks } from '../../graph/linked-tasks.js';
import { Card } from '../card.js';
import { useKeyBindings } from '../key-bindings-context.js';
import { noMatchText } from '../text-search.js';
import { plainLine, type StyledLine } from '../text/styled-text.js';
import { TextViewport } from '../text/text-viewport.js';
import { type DashboardLayout, dividerEdge } from './dashboard-layout.js';
import { taskGraphColumns, taskGraphLine } from './task-graph-lines.js';
import { taskRowColumns, taskRowEntries, taskRowLine } from './task-list-lines.js';
import { type FlatListEntry, type GraphTaskEntry, taskListWindow } from './task-list-window.js';

export interface TaskListProps {
  readonly content: TaskListContent;
  readonly selectedId: string | undefined;
  readonly showAll: boolean;
  readonly sort: TaskListSort;
  /** The text the list is filtered by; empty when it is not. */
  readonly search: string;
  /** Waiting text of a row with no question count; undefined leaves the column blank. */
  readonly waitingFor: (view: TaskView) => string | undefined;
  readonly layout: DashboardLayout;
  /** Highlight the border on the divider, which is grabbed. */
  readonly dividerActive: boolean;
}

type ListProps<Content extends TaskListContent> = Omit<TaskListProps, 'content'> & { readonly content: Content };

function flatLines(props: ListProps<FlatListContent>, visible: readonly FlatListEntry[]): StyledLine[] {
  const { content, selectedId, waitingFor, layout } = props;
  const entries = taskRowEntries(content.rows, waitingFor);
  const columns = taskRowColumns(entries, layout.listWidth);

  return visible.map(line => {
    if (line.kind !== 'task') {
      return plainLine(line.text, 'dim');
    }
    const { row } = line;

    return taskRowLine({
      row,
      waiting: entries[line.index]?.waiting,
      selected: row.view.task.id === selectedId,
      width: layout.listWidth,
      columns,
    });
  });
}

function graphLines(
  { content, selectedId, layout }: ListProps<GraphListContent>,
  visible: readonly GraphTaskEntry[]
): StyledLine[] {
  const columns = taskGraphColumns(content, layout.listWidth);

  const linked =
    selectedId === undefined
      ? new Set<string>()
      : linkedTasks(content.dependencies, selectedId, content.graph.hiddenUnder);

  return visible.map(entry => {
    const taskId = entry.row.view.task.id;

    return taskGraphLine({
      entry,
      columns,
      width: layout.listWidth,
      selected: taskId === selectedId,
      highlighted: linked.has(taskId),
    });
  });
}

function listLines(props: TaskListProps): StyledLine[] {
  const { content, selectedId, layout } = props;

  const selected = Math.max(
    content.rows.findIndex(row => row.view.task.id === selectedId),
    0
  );

  if (content.mode === 'graph') {
    return graphLines({ ...props, content }, taskListWindow(content.entries, selected, layout.listRows));
  }

  return flatLines({ ...props, content }, taskListWindow(content.entries, selected, layout.listRows));
}

function listTitle({ content, showAll, sort, search }: TaskListProps): string {
  if (content.mode === 'graph') {
    return 'Tasks (graph)';
  }
  const sortText = sort === 'default' ? '' : ` by ${sort}`;

  return `Tasks${sortText}${showAll ? ' (all)' : ''}${search.length === 0 ? '' : ` matching "${search}"`}`;
}

function noTasksText(what: 'open tasks' | 'tasks', newTaskKey: string | undefined): string {
  const create = newTaskKey === undefined ? 'Run fac new' : `Press ${newTaskKey}`;

  return `No ${what}. ${create} to create one.`;
}

function emptyText({ content, search, layout }: TaskListProps, newTaskKey: string | undefined): string {
  if (search.length > 0) {
    return noMatchText('task', { text: search, width: layout.listWidth });
  }

  return noTasksText(content.mode === 'graph' ? 'open tasks' : 'tasks', newTaskKey);
}

/**
 * The task list sized from the dashboard layout: active tasks, then the numbered queue, then done tasks, each later
 * group under a dim heading; or the graph of the open tasks, the selected one's links in cyan. Shows as many lines as fit and keeps the selection in view.
 */
export function TaskList(props: TaskListProps) {
  const { layout, dividerActive } = props;
  const keys = useKeyBindings();

  return (
    <Card
      title={listTitle(props)}
      headingTone="muted"
      focused={false}
      width={layout.list.width}
      height={layout.list.height}
      highlightEdge={dividerActive ? dividerEdge(layout, 'list') : undefined}
    >
      <TextViewport
        lines={listLines(props)}
        scroll={0}
        height={layout.listRows}
        emptyText={emptyText(props, keys.firstKey('new', 'dashboard'))}
        position={false}
      />
    </Card>
  );
}
