import { onTestFinished } from 'vitest';

import type { SplitEntry } from '../tasks/split-proposal.js';
import type { TaskState } from '../tasks/task-state.js';
import type { DriverHarnessInput } from './driver-harness.js';
import type { ScriptedRun } from './fake-runner.js';

import { SPLIT_FILE } from '../tasks/split-proposal.js';
import { DriverHarness } from './driver-harness.js';

/** A split entry; the title is "Add <key>" and the brief "Build <key>." in <key>.md. */
export type EntryInput = Pick<SplitEntry, 'key'> & Partial<SplitEntry>;

/**
 * A repo whose tasks run sketch (a persona that writes sketch.md, if-needed gate, proposesSplit) -> make (command), with
 * a task for each title.
 */
export class SplitFixture {
  readonly h: DriverHarness;

  constructor(options: Pick<DriverHarnessInput, 'store'> = {}) {
    this.h = DriverHarness.create({
      ...options,
      workflow: {
        stages: [
          { name: 'sketch', description: 'Sketch it', persona: 'sketcher', gate: 'if-needed', proposesSplit: true },
          { name: 'make', description: 'Make it', run: 'true', gate: 'human' },
        ],
      },
      personas: [{ name: 'sketcher', description: 'Sketches', prompt: 'You sketch.', writes: ['sketch.md'] }],
    });

    onTestFinished(() => this.h.dispose());
  }

  /** A run that needs no person and writes sketch.md, with the split and its briefs when entries are given. */
  static proposal(...entries: EntryInput[]): ScriptedRun {
    return SplitFixture.sketch(entries.length === 0 ? {} : SplitFixture.splitFiles(entries));
  }

  static sketch(files: Record<string, string> = {}): ScriptedRun {
    return { turns: [{ text: 'Sketched.\nNEEDS_HUMAN: NO', files: { 'sketch.md': 'A sketch.', ...files } }] };
  }

  /** split.json and one brief per entry. */
  static splitFiles(entries: readonly EntryInput[]): Record<string, string> {
    const tasks = entries.map(entry => ({ title: `Add ${entry.key}`, briefFile: `${entry.key}.md`, ...entry }));
    const briefs = new Map(tasks.map(({ key, briefFile }) => [briefFile, `Build ${key}.`]));

    return { ...Object.fromEntries(briefs), [SPLIT_FILE]: JSON.stringify({ tasks }) };
  }

  /** Ids of every task folder. */
  ids(): string[] {
    return this.h.store.taskIds();
  }

  /** Drives the task through a run that proposes the entries, so it waits at its gate. */
  async propose(task: TaskState, ...entries: EntryInput[]): Promise<TaskState> {
    this.h.runner.enqueue(SplitFixture.proposal(...entries));
    const waiting = await this.h.drive(task.id);
    if (waiting.status !== 'awaiting_gate') {
      throw new Error(`expected awaiting_gate, got ${waiting.status}: ${waiting.note}`);
    }

    return waiting;
  }

  queueOrder(): string[] {
    return this.h.app.queue().map(({ view }) => view.task.title);
  }
}
