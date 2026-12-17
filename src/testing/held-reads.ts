import assert from 'node:assert/strict';
import { vi } from 'vitest';

interface HeldRead<T> {
  readonly taskId: string;
  readonly resolve: (value: T) => void;
  readonly reject: (error: Error) => void;
}

/** Reads of a task's data that settle only when a test says so. */
export class HeldReads<T> {
  get taskIds(): string[] {
    return this.reads.map(read => read.taskId);
  }

  private readonly reads: HeldRead<T>[] = [];

  fail(index: number, error: Error): void {
    this.reads[index]?.reject(error);
  }

  /** Finishes the read at `index` (0 is the first one started). */
  finish(index: number, value: T): void {
    this.reads[index]?.resolve(value);
  }

  start(taskId: string): Promise<T> {
    return new Promise((resolve, reject) => this.reads.push({ taskId, resolve, reject }));
  }

  /** Waits until the reads started so far are those of `taskIds`, in that order. */
  async waitForStarted(taskIds: readonly string[]): Promise<void> {
    await vi.waitFor(() => {
      assert.deepEqual(this.taskIds, taskIds);
    });
  }
}
