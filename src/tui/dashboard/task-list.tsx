import type { TaskView } from '../../engine/engine-contracts.js';
import type { TaskListContent } from './task-list-content.js';

import { linkedTasks } from '../../graph/linked-tasks.js';
import { Card } from '../card.js';
import { useKeyBindings } from '../key-bindings-context.js';
import { plainLine, type StyledLine } from '../text/styled-text.js';
import { TextViewport } from '../text/text-viewport.js';
import { truncateText } from '../text/word-wrap.js';
import { type DashboardLayout, dividerEdge } from './dashboard-layout.js';
import { taskGraphColumns, taskGraphLine } from './task-graph-lines.js';
import { taskRowColumns, taskRowEntries, taskRowLine } from './task-list-lines.js';
import { type TaskListEntry, taskListWindow } from './task-list-window.js';

export interface TaskListProps {
  readonly content: TaskListContent;
  readonly selectedId: string | undefined;
  readonly showAll: boolean;
  /** The text the list is filtered by; empty when it is not. */
  readonly search: string;
  /** Waiting text of a row with no question count; undefined leaves the column blank. */
  readonly waitingFor: (view: TaskView) => string | undefined;
  readonly layout: DashboardLayout;
  /** Highlight the border on the divider, which is grabbed. */
  readonly dividerActive: boolean;
}

function flatLines(props: TaskListProps, visible: readonly TaskListEntry[]): StyledLine[] {
  const { content, selectedId, waitingFor, layout } = props;
  const entries = taskRowEntries(content.rows, waitingFor);
  const columns = taskRowColumns(entries, layout.listWidth);

  return visible.map(line => {
    if (line.kind !== 'task') {
      return plainLine(line.kind === 'heading' ? line.text : line.lanes, 'dim');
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
  { content, selectedId, layout }: TaskListProps,
  request: { visible: readonly TaskListEntry[]; linked: ReadonlySet<string> }
): StyledLine[] {
  const columns = taskGraphColumns(content, layout.listWidth);

  return request.visible.map(entry => {
    if (entry.kind === 'heading') {
      return plainLine(entry.text, 'dim');
    }
    const taskId = entry.kind === 'task' ? entry.row.view.task.id : undefined;

    return taskGraphLine({
      entry,
      columns,
      width: layout.listWidth,
      selected: taskId !== undefined && taskId === selectedId,
      highlighted: taskId !== undefined && request.linked.has(taskId),
    });
  });
}

function listLines(props: TaskListProps): StyledLine[] {
  const { content, selectedId, layout } = props;

  const selected = Math.max(
    content.rows.findIndex(row => row.view.task.id === selectedId),
    0
  );

  const visible = taskListWindow(content.entries, selected, layout.listRows);
  const { dependencies, graph } = content;
  if (dependencies === undefined || graph === undefined) {
    return flatLines(props, visible);
  }

  const linked =
    selectedId === undefined ? new Set<string>() : linkedTasks(dependencies, selectedId, graph.hiddenUnder);

  return graphLines(props, { visible, linked });
}

function listTitle({ content, showAll, search }: TaskListProps): string {
  if (content.dependencies !== undefined) {
    return 'Tasks (graph)';
  }

  return `Tasks${showAll ? ' (all)' : ''}${search.length === 0 ? '' : ` matching "${search}"`}`;
}

function noMatchText(search: string, width: number): string {
  return truncateText(`No task matches "${search}".`, width);
}

function noTasksText(what: 'open tasks' | 'tasks', newTaskKey: string | undefined): string {
  const create = newTaskKey === undefined ? 'Run fac new' : `Press ${newTaskKey}`;

  return `No ${what}. ${create} to create one.`;
}

function emptyText({ content, search, layout }: TaskListProps, newTaskKey: string | undefined): string {
  if (search.length > 0) {
    return noMatchText(search, layout.listWidth);
  }

  return noTasksText(content.dependencies === undefined ? 'tasks' : 'open tasks', newTaskKey);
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
