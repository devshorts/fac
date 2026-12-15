import type { GateQuestions } from '../tasks/gate-questions.js';
import type { TaskState } from '../tasks/task-state.js';
import type { ScriptedRun } from './fake-runner.js';

import { DriverHarness } from './driver-harness.js';

export const STORE_QUESTION = 'Which session store should we use?';
export const FORMATS_QUESTION = 'Which export formats should we ship?';

/** A synthesize(if-needed) -> build workflow whose fake synthesizer writes questions.md and, optionally, gate.json. */
export class GateFixture {
  /** Drives a new task until it waits at the synthesize gate after a run that wrote extraFiles. */
  static async awaitingTask(h: DriverHarness, extraFiles: Record<string, string>): Promise<TaskState> {
    const task = h.newTask();
    h.runner.enqueue(GateFixture.synthRun(extraFiles));
    const gated = await h.drive(task.id);
    if (gated.status !== 'awaiting_gate') {
      throw new Error(`expected awaiting_gate, got ${gated.status}`);
    }

    return gated;
  }

  static harness(options: { gateNote?: string } = {}): DriverHarness {
    return DriverHarness.create({
      workflow: {
        stages: [
          { name: 'synthesize', description: 'Synthesize', persona: 'synthesizer', gate: 'if-needed', ...options },
          { name: 'build', description: 'Build', persona: 'builder' },
        ],
      },
      personas: [
        { name: 'synthesizer', description: 'Synthesizes', writes: ['questions.md'], prompt: 'You synthesize.' },
        { name: 'builder', description: 'Builds', prompt: 'You build.' },
      ],
    });
  }

  /** A synthesizer run that writes questions.md plus extra files and ends with the given NEEDS_HUMAN signal. */
  static synthRun(extraFiles: Record<string, string> = {}, needsHuman: 'NO' | 'YES' = 'YES'): ScriptedRun {
    return {
      turns: [
        {
          text: `Wrote the questions.\nNEEDS_HUMAN: ${needsHuman}`,
          files: { 'questions.md': '1. Which store?', ...extraFiles },
        },
      ],
    };
  }

  static validGate(stage = 'synthesize'): GateQuestions {
    return {
      stage,
      summary: 'Pick the session store and the export formats.',
      questions: [
        {
          id: 'store',
          header: 'Store',
          question: STORE_QUESTION,
          multiSelect: false,
          options: [
            { label: 'Redis (Recommended)', description: 'Already runs in staging.' },
            { label: 'Postgres', description: 'One store for everything.' },
          ],
        },
        {
          id: 'formats',
          header: 'Formats',
          question: FORMATS_QUESTION,
          multiSelect: true,
          options: [
            { label: 'CSV (Recommended)', description: 'Opens in spreadsheets.' },
            { label: 'JSON', description: 'Keeps nested fields.' },
          ],
        },
      ],
    };
  }

  /** gate.json content for a valid gate of the given stage. */
  static validGateFile(stage = 'synthesize'): string {
    return JSON.stringify(GateFixture.validGate(stage));
  }
}
