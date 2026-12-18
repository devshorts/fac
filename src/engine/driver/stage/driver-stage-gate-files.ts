import type { PersonaEntry, PersonaGroupStage, PersonaStage } from '../../../config/schema.js';
import type { TaskStore } from '../../../tasks/task-store.js';
import type { PersonaRuns } from '../personas/driver-persona-runs.js';
import type { PersonaOutcome } from '../personas/persona-results.js';

import { personaEntries } from '../../../config/schema.js';
import {
  describeGateProblem,
  GATE_QUESTIONS_FILE,
  gateFileFor,
  gateMarkdownFiles,
  type GateQuestions,
  markdownOnlyMessage,
  mergeGateQuestions,
  readGateQuestions,
} from '../../../tasks/gate-questions.js';
import { isWaitingPass, type PassGate } from '../../transitions/transitions.js';

export interface StageGateFilesDeps {
  store: TaskStore;
  personaRuns: PersonaRuns;
}

type PersonaGateRead = { kind: 'markdown-only'; note: string } | { kind: 'questions'; gate: GateQuestions };

/** Owns the gate question files that the personas of a stage leave in the task folder. */
export class StageGateFiles {
  constructor(private readonly deps: StageGateFilesDeps) {}

  /** Removes the gate files of every persona of a gated stage, also of those the coming round leaves out. */
  clear(stage: PersonaGroupStage | PersonaStage, taskId: string): void {
    if (stage.gate === 'auto') {
      return;
    }
    const files = personaEntries(stage).map(entry => gateFileFor(stage, entry.persona));

    for (const file of new Set([GATE_QUESTIONS_FILE, ...files])) {
      this.deps.store.removeTaskFile(taskId, file);
    }
  }

  /**
   * When the task will wait, merges the usable gate files of the round into gate.json. The gate note names the files of
   * each other persona, except one that said it needs no human.
   */
  withMergedGate(input: {
    stage: PersonaGroupStage;
    taskId: string;
    finished: ReadonlyArray<{ entry: PersonaEntry; result: PersonaOutcome }>;
    result: PersonaOutcome;
    passGate: PassGate;
  }): PersonaOutcome {
    const { stage, taskId, finished, result, passGate } = input;
    if (!isWaitingPass(stage, result, passGate)) {
      return result;
    }
    const sets: { persona: string; gate: GateQuestions }[] = [];
    const notes: string[] = [];

    for (const { entry, result: own } of finished) {
      const read = this.read(stage, entry, taskId);
      if (read.kind === 'questions') {
        sets.push({ persona: entry.persona, gate: read.gate });
      } else if (own.kind === 'pass' && own.needsHuman !== false) {
        notes.push(read.note);
      }
    }

    if (sets.length > 0) {
      const merged = mergeGateQuestions(stage.name, sets);
      this.deps.store.writeTaskFile(taskId, GATE_QUESTIONS_FILE, `${JSON.stringify(merged, null, 2)}\n`);
    }

    return notes.length === 0 ? result : { ...result, gateNote: notes.join(' ') };
  }

  /** When the task will wait and gate.json is not usable, adds the note that points at the persona's markdown. */
  withPersonaGate(input: {
    stage: PersonaStage;
    taskId: string;
    result: PersonaOutcome;
    passGate: PassGate;
  }): PersonaOutcome {
    const { stage, taskId, result, passGate } = input;
    if (!isWaitingPass(stage, result, passGate)) {
      return result;
    }
    const read = this.read(stage, stage, taskId);

    return read.kind === 'markdown-only' ? { ...result, gateNote: read.note } : result;
  }

  private read(stage: PersonaGroupStage | PersonaStage, entry: PersonaEntry, taskId: string): PersonaGateRead {
    const file = gateFileFor(stage, entry.persona);
    const read = readGateQuestions(this.deps.store.readTaskFile(taskId, file), stage.name);
    if (read.kind === 'ok') {
      return { kind: 'questions', gate: read.gate };
    }

    const note = markdownOnlyMessage({
      problem: describeGateProblem(read, file),
      files: gateMarkdownFiles(this.deps.personaRuns.forStage(entry)),
    });

    return { kind: 'markdown-only', note };
  }
}
