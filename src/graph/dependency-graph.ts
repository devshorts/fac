import { isOpen, type TaskState } from '../tasks/task-state.js';
import { TREE_GLYPHS } from './tree-glyphs.js';

export type DependencyGraphTask = Pick<TaskState, 'dependsOn' | 'id' | 'status'>;

/** One task of the graph, below the task it is drawn under. */
export interface DependencyGraphRow {
  readonly taskId: string;
  /** The tree lines left of the task; empty for a task at the left edge. */
  readonly prefix: string;
  /** 0 at the left edge. The rows under a task are those right after it with a greater depth. */
  readonly depth: number;
  /** Ids of the drawn tasks it waits for besides the one it is drawn under. */
  readonly alsoWaitsFor: readonly string[];
}

/** A task with the tasks drawn under it. */
interface TaskTree {
  readonly task: DependencyGraphTask;
  readonly children: readonly TaskTree[];
  /** Place in the input of its first task. */
  readonly rank: number;
}

/** Task id -> id of the task it is drawn under; tasks at the left edge are absent. */
type ParentIds = ReadonlyMap<string, string>;

/** The ids the graph joins a task to: its dependencies, or none for a done task, which waits for nothing. */
export function graphDependencies(task: DependencyGraphTask): string[] {
  return task.status === 'done' ? [] : task.dependsOn;
}

/** Open tasks, and done tasks that an open task waits on. */
function shownTasks(tasks: readonly DependencyGraphTask[]): DependencyGraphTask[] {
  const open = tasks.filter(isOpen);
  const waitedOn = new Set(open.flatMap(task => task.dependsOn));

  return tasks
    .filter(task => isOpen(task) || (task.status === 'done' && waitedOn.has(task.id)))
    .map(task => ({ ...task, dependsOn: graphDependencies(task) }));
}

/** Tasks linked to each other, directly or through others; groups and their tasks keep the input order. */
function linkedGroups(shown: readonly DependencyGraphTask[]): DependencyGraphTask[][] {
  const groupOf = new Map(shown.map(task => [task.id, new Set([task.id])]));

  for (const task of shown) {
    for (const dependencyId of task.dependsOn) {
      const own = groupOf.get(task.id);
      const other = groupOf.get(dependencyId);
      if (own === undefined || other === undefined || own === other) {
        continue;
      }

      other.forEach(id => {
        own.add(id);
        groupOf.set(id, own);
      });
    }
  }

  return [...new Set(groupOf.values())].map(ids => shown.filter(task => ids.has(task.id)));
}

function isUnder(taskId: string, ancestorId: string, parents: ParentIds): boolean {
  let current: string | undefined = taskId;
  while (current !== undefined && current !== ancestorId) {
    current = parents.get(current);
  }

  return current === ancestorId;
}

/** The first shown task each one waits for. In a cycle, the dependency that would close the circle is passed over. */
function parentIds(shown: readonly DependencyGraphTask[]): ParentIds {
  const shownIds = new Set(shown.map(task => task.id));
  const parents = new Map<string, string>();

  for (const task of shown) {
    const parent = task.dependsOn.find(id => shownIds.has(id) && !isUnder(id, task.id, parents));
    if (parent !== undefined) {
      parents.set(task.id, parent);
    }
  }

  return parents;
}

/** The trees under `parentId`, or those at the left edge for undefined, by the first task in each. */
function treesUnder(
  parentId: string | undefined,
  context: { shown: readonly DependencyGraphTask[]; parents: ParentIds }
): TaskTree[] {
  const { shown, parents } = context;

  return shown
    .flatMap((task, index): TaskTree[] => {
      if (parents.get(task.id) !== parentId) {
        return [];
      }
      const children = treesUnder(task.id, context);

      return [{ task, children, rank: Math.min(index, ...children.map(child => child.rank)) }];
    })
    .toSorted((a, b) => a.rank - b.rank);
}

/** The rows of `trees`; `indent` is undefined at the left edge, where no line leads to a task. */
function treeRows(
  trees: readonly TaskTree[],
  depth: number,
  indent?: string
): Omit<DependencyGraphRow, 'alsoWaitsFor'>[] {
  return trees.flatMap(({ task, children }, index) => {
    const last = index === trees.length - 1;
    const branch = last ? TREE_GLYPHS.lastTaskBranch : TREE_GLYPHS.taskBranch;
    const prefix = indent === undefined ? '' : `${indent}${branch}`;
    const below = indent === undefined ? '' : `${indent}${last ? TREE_GLYPHS.taskBlank : TREE_GLYPHS.taskRail}`;

    return [{ taskId: task.id, prefix, depth }, ...treeRows(children, depth + 1, below)];
  });
}

function otherDependencies(shown: readonly DependencyGraphTask[], parents: ParentIds): Map<string, string[]> {
  const shownIds = new Set(shown.map(task => task.id));

  return new Map(
    shown.map(({ id, dependsOn }) => [
      id,
      dependsOn.filter(other => shownIds.has(other) && other !== id && other !== parents.get(id)),
    ])
  );
}

/**
 * The open tasks as trees: each task sits once, under the first task it waits for. Trees of linked tasks stay
 * together; input order decides which of them, and which child of a task, comes first.
 */
export function dependencyGraphRows(tasks: readonly DependencyGraphTask[]): DependencyGraphRow[] {
  return linkedGroups(shownTasks(tasks)).flatMap(shown => {
    const parents = parentIds(shown);
    const others = otherDependencies(shown, parents);

    return treeRows(treesUnder(undefined, { shown, parents }), 0).map(row => ({
      ...row,
      alsoWaitsFor: others.get(row.taskId) ?? [],
    }));
  });
}

/** " (also waits for T-040, T-041)", to follow the title of a task; empty for no ids. */
export function alsoWaitsForLabel(taskIds: readonly string[]): string {
  return taskIds.length === 0 ? '' : ` (also waits for ${taskIds.join(', ')})`;
}
