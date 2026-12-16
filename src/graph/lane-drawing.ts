/** A link row only connects the task rows around it. `lines` has no trailing spaces. */
export type DependencyGraphRow =
  | { readonly kind: 'link'; readonly lines: string }
  | { readonly kind: 'task'; readonly lines: string; readonly taskId: string };

/**
 * Draws rows top to bottom. A lane is two characters wide and runs from a task down to a task that waits for it; it
 * is free when no line runs in it.
 */
export class LaneDrawing {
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
