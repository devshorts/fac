import type { SizeCap } from '../config/schema.js';
import type { GateOption, GateQuestion, GateQuestions } from '../tasks/gate-questions.js';
import type { TaskState } from '../tasks/task-state.js';
import type { ScriptedRun } from './fake-runner.js';

import { DriverHarness } from './driver-harness.js';

export const STORE_QUESTION = 'Which session store should we use?';
export const FORMATS_QUESTION = 'Which export formats should we ship?';

const CHOICES = [1, 2, 3, 4];

/** The preview of two of fourByFour's options: one as text, one as a link. */
const CHOICE_PREVIEWS: Readonly<Partial<Record<string, string>>> = {
  '1.2': 'preview of choice 1.2\n    indented under it',
  '3.1': 'https://example.com/boards/choice-3-1',
};

function numberedOption(question: number, option: number): GateOption {
  const name = `${question}.${option}`;
  const preview = CHOICE_PREVIEWS[name];

  return {
    label: `Choice ${name}${option === 1 ? ' (Recommended)' : ''}`,
    description: `What choice ${name} means.`,
    ...(preview === undefined ? {} : { preview }),
  };
}

function numberedQuestion(question: number): GateQuestion {
  return {
    id: `question-${question}`,
    header: `Q${question}`,
    question: `Which choice fits question ${question}?`,
    multiSelect: question % 2 === 0,
    options: CHOICES.map(option => numberedOption(question, option)),
  };
}

/** A synthesize(if-needed) -> build workflow whose fake synthesizer writes questions.md and, optionally, gate.json. */
export const GateFixture = {
  /** Drives a new task until it waits at the synthesize gate after a run that wrote extraFiles. */
  async awaitingTask(h: DriverHarness, extraFiles: Record<string, string>): Promise<TaskState> {
    const task = h.newTask();
    h.runner.enqueue(GateFixture.synthRun(extraFiles));
    const gated = await h.drive(task.id);
    if (gated.status !== 'awaiting_gate') {
      throw new Error(`expected awaiting_gate, got ${gated.status}`);
    }

    return gated;
  },

  /** The largest gate: four questions of four options, each with its own label and description. */
  fourByFour(stage = 'synthesize'): GateQuestions {
    return { stage, summary: 'Answer four questions of four choices.', questions: CHOICES.map(numberedQuestion) };
  },

  harness(options: { gateNote?: string; sizeCap?: SizeCap } = {}): DriverHarness {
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
  },

  /** A synthesizer run that writes questions.md plus extra files and ends with the given NEEDS_HUMAN signal. */
  synthRun(extraFiles: Record<string, string> = {}, needsHuman: 'NO' | 'YES' = 'YES'): ScriptedRun {
    return {
      turns: [
        {
          text: `Wrote the questions.\nNEEDS_HUMAN: ${needsHuman}`,
          files: { 'questions.md': '1. Which store?', ...extraFiles },
        },
      ],
    };
  },

  validGate(stage = 'synthesize'): GateQuestions {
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
  },

  /** gate.json content for a valid gate of the given stage. */
  validGateFile(stage = 'synthesize'): string {
    return JSON.stringify(GateFixture.validGate(stage));
  },
};
