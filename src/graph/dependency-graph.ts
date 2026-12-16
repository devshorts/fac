import { type TaskState, TERMINAL_STATUSES } from '../tasks/task-state.js';

export type DependencyGraphTask = Pick<TaskState, 'dependsOn' | 'id' | 'status'>;

/** A link row only connects the task rows around it. `lines` has no trailing spaces. */
export type DependencyGraphRow =
  | { readonly kind: 'link'; readonly lines: string }
  | { readonly kind: 'task'; readonly lines: string; readonly taskId: string };

/** Open tasks, and done tasks that an open task waits on. */
function shownTasks(tasks: readonly DependencyGraphTask[]): DependencyGraphTask[] {
  const open = tasks.filter(task => !TERMINAL_STATUSES.has(task.status));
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

/**
 * Draws rows top to bottom. A lane is two characters wide and runs from a task down to a task that waits for it; it
 * is free when no line runs in it.
 */
class LaneDrawing {
  readonly rows: DependencyGraphRow[] = [];
  /** Lane -> the task it runs to. */
  private readonly active = new Map<number, string>();
  private leftmost = 0;
  /** Lane of the task in the last row; undefined when that row links lanes. */
  private taskLaneAbove: number | undefined;

  addTask(taskId: string, dependentIds: readonly string[]): void {
    const lane = this.joinLanesTo(taskId) ?? this.unlinkedLane();
    this.active.delete(lane);
    this.rows.push({ kind: 'task', lines: this.draw(new Map([[2 * lane, 'o']])), taskId });
    this.taskLaneAbove = lane;

    this.branch(lane, dependentIds);
  }

  /** A task directly below an unrelated one in the same lane would read as linked to it. */
  startGroup(): void {
    this.leftmost = this.taskLaneAbove === 0 ? 1 : 0;
  }

  private branch(lane: number, [first, ...others]: readonly string[]): void {
    if (first === undefined) {
      return;
    }
    this.active.set(lane, first);

    for (const dependentId of others) {
      const target = this.freeLaneFrom(lane + 1);
      this.link({ from: lane, to: target, corner: '\\' });
      this.active.set(target, dependentId);
    }
  }

  /** The active lanes as `|`, with marks (column -> character) drawn over them. */
  private draw(marks: ReadonlyMap<number, string>): string {
    const lastColumn = Math.max(...marks.keys(), ...[...this.active.keys()].map(lane => 2 * lane));

    return Array.from(
      { length: lastColumn + 1 },
      (_, column) => marks.get(column) ?? (this.isActiveColumn(column) ? '|' : ' ')
    ).join('');
  }

  private freeLaneFrom(start: number, taken?: number): number {
    let lane = start;
    while (this.active.has(lane) || lane === taken) {
      lane += 1;
    }

    return lane;
  }

  private isActiveColumn(column: number): boolean {
    return column % 2 === 0 && this.active.has(column / 2);
  }

  /** Ends every lane that runs to the task in the lowest of them, which it returns; undefined when none does. */
  private joinLanesTo(taskId: string): number | undefined {
    const [lowest, ...others] = [...this.active]
      .filter(([, target]) => target === taskId)
      .map(([lane]) => lane)
      .toSorted((a, b) => a - b);

    if (lowest === undefined) {
      return undefined;
    }

    for (const lane of others.toReversed()) {
      this.active.delete(lane);
      this.link({ from: lowest, to: lane, corner: '/' });
    }

    return lowest;
  }

  /** A row with a line from lane `from` to lane `to` on its right; active lanes between them stay `|`. */
  private link({ from, to, corner }: { from: number; to: number; corner: '/' | '\\' }): void {
    const marks = new Map<number, string>([[2 * to - 1, corner]]);

    for (let column = 2 * from + 1; column < 2 * to - 1; column += 1) {
      if (!this.isActiveColumn(column)) {
        marks.set(column, '-');
      }
    }

    this.rows.push({ kind: 'link', lines: this.draw(marks) });
    this.taskLaneAbove = undefined;
  }

  private unlinkedLane(): number {
    return this.freeLaneFrom(this.leftmost, this.taskLaneAbove);
  }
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
