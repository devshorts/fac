import { isOpen, type TaskState } from '../tasks/task-state.js';
import { type DependencyGraphRow, LaneDrawing } from './lane-drawing.js';

export type DependencyGraphTask = Pick<TaskState, 'dependsOn' | 'id' | 'status'>;

/** Open tasks, and done tasks that an open task waits on. */
function shownTasks(tasks: readonly DependencyGraphTask[]): DependencyGraphTask[] {
  const open = tasks.filter(isOpen);
  const waitedOn = new Set(open.flatMap(task => task.dependsOn));

  return tasks.filter(task => task.status !== 'cancelled' && (task.status !== 'done' || waitedOn.has(task.id)));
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

/** Each task below the tasks it waits for, chain by chain. An edge of an existing cycle may still run upward. */
function printOrder(group: readonly DependencyGraphTask[]): DependencyGraphTask[] {
  const byId = new Map(group.map(task => [task.id, task]));
  const waitedOn = new Set(group.flatMap(task => task.dependsOn));
  const seen = new Set<string>();
  const ordered: DependencyGraphTask[] = [];

  const visit = (task: DependencyGraphTask | undefined): void => {
    if (task === undefined || seen.has(task.id)) {
      return;
    }
    seen.add(task.id);

    task.dependsOn.forEach(id => {
      visit(byId.get(id));
    });

    ordered.push(task);
  };

  [...group.filter(task => !waitedOn.has(task.id)), ...group].forEach(task => {
    visit(task);
  });

  return ordered;
}

/** Input order decides which group of linked tasks, and which chain in it, comes first. */
export function dependencyGraphRows(tasks: readonly DependencyGraphTask[]): DependencyGraphRow[] {
  const drawing = new LaneDrawing();

  for (const group of linkedGroups(shownTasks(tasks))) {
    const ordered = printOrder(group);
    drawing.startGroup();

    ordered.forEach((task, index) => {
      const below = ordered.slice(index + 1).filter(other => other.dependsOn.includes(task.id));

      drawing.addTask(
        task.id,
        below.map(other => other.id)
      );
    });
  }

  return drawing.rows;
}
