import type { FactoryConfig, Persona, PersonaEntry, PersonaGroupStage, PersonaStage } from '../config/schema.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { NewInput, TaskState } from '../tasks/task-state.js';
import type { TaskStore } from '../tasks/task-store.js';
import type { FinishedPersonaRun, PersonaRuns } from './driver-persona-runs.js';
import type { StageRunChannel } from './driver-run-channel.js';
import type { StageRun } from './driver-stage-run.js';
import type { TaskRecord } from './driver-task-record.js';
import type { BuiltPrompt } from './engine-contracts.js';
import type { PersonaOutcome, PersonaResult } from './persona-results.js';

import { personaOutputs, sizeCapOf } from '../config/schema.js';
import { gateFileFor } from '../tasks/gate-questions.js';
import { failsOwedVerdict } from '../tasks/owed-verdict.js';
import { parseBlockedReason } from './blocked-report.js';
import { RESUME_FAILURE_REASONS } from './held-messages.js';
import { deliveryOf, keptOutputs, repeatedDelivery } from './kept-outputs.js';
import { personaPrompt } from './persona-prompt.js';
import { parseSignals } from './signals.js';
import { flagsReadFrom } from './stage-lookup.js';
import { TaskFileSnapshot } from './task-file-snapshot.js';
import { withSizeSignal } from './task-sizing.js';

export const NEW_SESSION_NOTE = 'Started a new session because the saved one no longer exists';

export interface JudgedPersonaRunDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  store: TaskStore;
  personaRuns: PersonaRuns;
  /** The FAC_* variables of a task. */
  commandEnv: (task: TaskState) => Record<string, string>;
}

export interface JudgedRunInput {
  stage: PersonaGroupStage | PersonaStage;
  entry: PersonaEntry;
  /** Only for a stage with several personas. */
  round?: number;
  /** Absent: the persona starts a new session. */
  resumeSessionId?: string;
}

/** Runs one persona of a stage from prompt to verdict. The gate and the other personas are left to StageExecutor. */
export class JudgedPersonaRuns {
  constructor(private readonly deps: JudgedPersonaRunDeps) {}

  async run(input: JudgedRunInput, run: StageRun): Promise<PersonaResult> {
    const { stage, round } = input;
    const { record, channel } = run;
    const persona = this.deps.personaRuns.forStage(input.entry);
    const feedback = run.feedback ?? record.state.pendingFeedback;

    // A reply asks for a change, even one with the same words as the last.
    const repeated = run.revising
      ? undefined
      : repeatedDelivery(record.state.runs, { stage: stage.name, persona: persona.name, feedback });

    const read = (name: string) => this.deps.store.readTaskFile(record.taskId, name);
    const kept = repeated === undefined ? [] : keptOutputs(repeated, read);
    const files = TaskFileSnapshot.take(this.deps.store, record.taskId, { names: personaOutputs(persona), kept });

    const newInput = feedback !== undefined && repeated === undefined ? 'feedback' : undefined;
    const { runId, outcome } = await this.start({ ...input, persona, feedback, newInput }, run);
    if (outcome.stopped) {
      return { result: { kind: 'stopped' }, written: undefined };
    }
    if (outcome.exitCode !== 0) {
      const reason = `${persona.name} exited with code ${outcome.exitCode}`;

      return { result: { kind: 'error', reason }, written: undefined };
    }

    const { turnTexts, sessionId } = outcome;
    const result = this.finish({ record, stage: stage.name, persona, runId, files, turnTexts });
    if (result.kind === 'pass') {
      record.updateRun(runId, { delivery: deliveryOf(persona.writes, { feedback, read }) });
    }
    if (sessionId !== undefined) {
      await this.deliverLateMessages({ record, channel, stage: stage.name, persona, round, sessionId });
    }

    return { result, written: this.fileSections(record.taskId, files.written()) };
  }

  /**
   * Messages that arrived after the agent's final turn belong to the session that just ran, so they are sent there
   * before the stage result moves the task on. A pause, stop or interrupt ends delivery; the driver handles it. A failed
   * delivery also ends it without changing the stage result: the messages go back to the channel for the driver's hand-over.
   */
  private async deliverLateMessages(input: {
    record: TaskRecord;
    channel: StageRunChannel;
    stage: string;
    persona: Persona;
    round: number | undefined;
    sessionId: string;
  }): Promise<void> {
    const { record, channel } = input;

    for (;;) {
      if (record.halted || channel.control() !== 'continue') {
        return;
      }
      const messages = channel.takeMessages();
      if (messages.length === 0) {
        return;
      }

      try {
        const { outcome } = await this.deps.personaRuns.chat({ ...input, text: messages.join('\n\n') });
        if (outcome.resumeFailure !== undefined) {
          channel.returnUndelivered({ texts: messages, reason: RESUME_FAILURE_REASONS[outcome.resumeFailure] });

          return;
        }
      } catch (error) {
        channel.returnUndelivered({ texts: messages, reason: (error as Error).message });

        return;
      }
    }
  }

  /** `## <file>`, a blank line and the content of each file that exists; undefined when none does. */
  private fileSections(taskId: string, names: readonly string[]): string | undefined {
    const sections = names.flatMap(name => {
      const content = this.deps.store.readTaskFile(taskId, name);

      return content === undefined ? [] : [`## ${name}\n\n${content}`];
    });

    return sections.length > 0 ? sections.join('\n\n') : undefined;
  }

  private finish(input: {
    record: TaskRecord;
    stage: string;
    persona: Persona;
    runId: string;
    files: TaskFileSnapshot;
    turnTexts: readonly string[];
  }): PersonaOutcome {
    const { record, persona, files } = input;
    const signals = parseSignals(input.turnTexts, flagsReadFrom(this.deps.config.workflow, input.stage));
    const { verdict, needsHuman, size, flags } = signals;
    record.updateRun(input.runId, { verdict, needsHuman, size, flags });
    if (size !== undefined) {
      record.update(task => ({ ...task, size: withSizeSignal(task.size, size) }));
    }
    const lastTurn = input.turnTexts.at(-1) ?? '';
    if (persona.captureTo !== undefined) {
      if (lastTurn.trim() === '') {
        const reason = `${persona.name} returned no text for ${persona.captureTo}`;

        return { kind: 'fail', reason, failureContext: `${reason}; see the run log for what the agent did.` };
      }
      this.deps.store.writeTaskFile(record.taskId, persona.captureTo, lastTurn);
    }
    const blockedReason = parseBlockedReason(lastTurn.split('\n'));
    if (blockedReason !== undefined) {
      return { kind: 'blocked', reason: blockedReason, failureContext: lastTurn };
    }
    if (signals.noChanges !== undefined && verdict !== 'fail') {
      return { kind: 'no-changes', persona: persona.name, reason: signals.noChanges.reason };
    }

    return this.judge({
      record,
      persona,
      files,
      verdict: signals.verdict,
      lastTurn,
      needsHuman: signals.needsHuman,
    });
  }

  private judge(input: {
    record: TaskRecord;
    persona: Persona;
    files: TaskFileSnapshot;
    verdict: 'fail' | 'pass' | undefined;
    needsHuman: boolean | undefined;
    lastTurn: string;
  }): PersonaOutcome {
    const { persona, record, files } = input;
    const written = files.written();
    const unwritten = persona.writes.filter(name => !written.includes(name));
    if (unwritten.length > 0) {
      const reason = `${persona.name} did not write ${unwritten.join(', ')}`;

      return { kind: 'fail', reason, failureContext: reason };
    }
    if (failsOwedVerdict(persona, input.verdict)) {
      const reason = input.verdict === 'fail' ? `${persona.name} verdict FAIL` : `${persona.name} gave no verdict`;

      return {
        kind: 'fail',
        reason,
        failureContext: this.fileSections(record.taskId, persona.writes) ?? input.lastTurn,
      };
    }

    return { kind: 'pass', needsHuman: input.needsHuman };
  }

  private promptFor(
    stage: JudgedRunInput['stage'],
    input: { record: TaskRecord; persona: Persona; feedback?: string }
  ): BuiltPrompt {
    const { record, persona, feedback } = input;
    const task = record.state;

    return personaPrompt(this.deps, {
      persona,
      stage,
      task,
      env: this.deps.commandEnv(task),
      gateFile: gateFileFor(stage, persona.name),
      sizeCap: sizeCapOf(stage),
      feedback,
    });
  }

  /**
   * When the saved session is missing, the same prompt runs once more in a new session, unless a pause, a stop or an
   * interrupt came in.
   */
  private async start(
    {
      stage,
      persona,
      round,
      resumeSessionId,
      feedback,
      newInput,
    }: JudgedRunInput & { persona: Persona; feedback?: string; newInput?: NewInput },
    { record, channel }: StageRun
  ): Promise<FinishedPersonaRun> {
    const { personaRuns } = this.deps;
    const prompt = this.promptFor(stage, { record, persona, feedback });
    const input = { record, channel, stage: stage.name, persona, round, prompt, newInput };

    const attempt = await personaRuns.run({ ...input, resumeSessionId });

    if (attempt.outcome.resumeFailure !== 'session-missing' || record.halted || channel.control() !== 'continue') {
      return attempt;
    }

    return personaRuns.run({ ...input, note: NEW_SESSION_NOTE });
  }
}
