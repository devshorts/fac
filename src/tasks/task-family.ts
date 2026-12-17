import type { TaskState } from './task-state.js';

export type SiblingTask = Pick<TaskState, 'branch' | 'id' | 'status' | 'title'>;

export interface TaskFamily {
  /** title is absent when the parent's state.yaml is gone or unreadable. */
  parent: { id: string; title?: string };
  /** The other tasks with the same parent, in the order of `tasks`; [] when there are none. */
  siblings: SiblingTask[];
  /** Ids of siblings in this task's dependsOn. */
  before: string[];
  /** Ids of siblings whose dependsOn has this task. */
  after: string[];
}

/** undefined when the task has no parent. */
export function taskFamily(task: TaskState, tasks: readonly TaskState[]): TaskFamily | undefined {
  const { parent } = task;
  if (parent === undefined) {
    return undefined;
  }

  const siblings = tasks.filter(other => other.parent === parent && other.id !== task.id);

  return {
    parent: { id: parent, title: tasks.find(other => other.id === parent)?.title },
    siblings: siblings.map(({ id, title, status, branch }) => ({ id, title, status, branch })),
    before: siblings.filter(sibling => task.dependsOn.includes(sibling.id)).map(({ id }) => id),
    after: siblings.filter(sibling => sibling.dependsOn.includes(task.id)).map(({ id }) => id),
  };
}

/** The one sibling in dependsOn that is not done; undefined when there are none or several. */
export function siblingBelow(task: TaskState, tasks: readonly TaskState[]): TaskState | undefined {
  const { parent, dependsOn } = task;
  if (parent === undefined) {
    return undefined;
  }

  const unfinished = tasks.filter(
    other => other.parent === parent && dependsOn.includes(other.id) && other.status !== 'done'
  );

  return unfinished.length === 1 ? unfinished[0] : undefined;
}

/** Looks up the ids of a task's children, in the order of `tasks`; [] when it has none. */
export function childIdLookup(tasks: readonly TaskState[]): (taskId: string) => string[] {
  const idsByParent = new Map<string, string[]>();

  for (const { id, parent } of tasks) {
    if (parent === undefined) {
      continue;
    }

    const siblings = idsByParent.get(parent);
    if (siblings === undefined) {
      idsByParent.set(parent, [id]);
    } else {
      siblings.push(id);
    }
  }

  return taskId => idsByParent.get(taskId) ?? [];
}
