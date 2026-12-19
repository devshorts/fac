import type { FactoryConfig, Persona, PersonaEntry, PersonaGroupStage, PersonaStage } from '../../../config/schema.js';
import type { GitService } from '../../../git/git-service.js';
import type { FactoryPaths } from '../../../paths/factory-paths.js';
import type { TaskState } from '../../../tasks/task-state.js';
import type { TaskStore } from '../../../tasks/task-store.js';
import type { BuiltPrompt } from '../../engine-contracts.js';
import type { TaskRecord } from '../driver-task-record.js';
import type { StageRun } from '../stage/driver-stage-run.js';
import type { FinishedPersonaRun, PersonaRuns } from './driver-persona-runs.js';
import type { StageRunChannel } from './driver-run-channel.js';
import type { PersonaOutcome, PersonaResult } from './persona-results.js';

import { personaOutputs, sizeCapOf } from '../../../config/schema.js';
import { gateFileFor } from '../../../tasks/gate-questions.js';
import { NEW_SESSION_NOTE } from '../../../tasks/new-session-note.js';
import { failsOwedVerdict } from '../../../tasks/owed-verdict.js';
import { personaPrompt } from '../../prompts/persona-prompt.js';
import { buildResumeMessage } from '../../prompts/prompt.js';
import { parseBlockedReason } from '../../signals/blocked-report.js';
import { parseSignals } from '../../signals/signals.js';
import { withSizeSignal } from '../../signals/task-sizing.js';
import { findStage, flagsReadFrom } from '../../workflow/stage-lookup.js';
import { needScopeChecks } from '../checks/task-scopes.js';
import { type LimitHit, limitNote, limitText, taskLimitHit } from '../limits/run-limits.js';
import { RESUME_FAILURE_REASONS } from './held-messages.js';
import { deliveryOf, keptOutputs, repeatedDelivery } from './kept-outputs.js';
import { TaskFileSnapshot } from './task-file-snapshot.js';

export interface JudgedPersonaRunDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  store: TaskStore;
  git: Pick<GitService, 'isAncestor' | 'revParse'>;
  personaRuns: PersonaRuns;
  /** The FAC_* variables of a task; hasScopes as for buildCommandEnv. */
  commandEnv: (task: TaskState, hasScopes: boolean) => Record<string, string>;
}

export interface JudgedRunInput {
  stage: PersonaGroupStage | PersonaStage;
  entry: PersonaEntry;
  /** Only for a stage with several personas. */
  round?: number;
  /** Absent: the persona starts a new session. */
  resumeSessionId?: string;
  /** Optional remark recorded on the run (e.g. why a cold session started afresh). */
  note?: string;
}

interface LateDelivery {
  record: TaskRecord;
  channel: StageRunChannel;
  stage: string;
  persona: Persona;
  round: number | undefined;
  sessionId: string;
}

/** Runs one persona of a stage from prompt to verdict. The gate and the other personas are left to StageExecutor. */
export class JudgedPersonaRuns {
  constructor(private readonly deps: JudgedPersonaRunDeps) {}

  async run(input: JudgedRunInput, run: StageRun): Promise<PersonaResult> {
    const { stage, round } = input;
    const { record, channel } = run;
    const place = { taskId: record.taskId, stage: stage.name };
    const spent = taskLimitHit(record.state, this.deps.config.workflow);
    if (spent !== undefined) {
      return limitResult(spent, place);
    }

    const persona = this.deps.personaRuns.forStage(input.entry);
    const feedback = run.feedback ?? record.state.pendingFeedback;

    const { files, repeated } = this.snapshot(record, { stage: stage.name, persona, feedback, revising: run.revising });
    const newFeedback = feedback !== undefined && repeated === undefined;
    const finished = await this.start({ ...input, persona, feedback, newFeedback }, run);
    const settled = this.settle(finished, { persona, place });
    if (settled !== undefined) {
      return settled;
    }

    const { runId, outcome } = finished;
    const result = this.conclude({ record, stage: stage.name, persona, runId, files, feedback }, outcome.turnTexts);
    const late = { record, channel, stage: stage.name, persona, round, sessionId: outcome.sessionId };
    const limit = finished.limit ?? (await this.lateLimit(late));
    if (limit !== undefined) {
      return limitResult(limit, place);
    }

    return { result, written: this.fileSections(record.taskId, files.written()) };
  }

  /** Records the run's head and verdict and judges its turns; a pass records what it delivered. */
  private conclude(
    input: {
      record: TaskRecord;
      stage: string;
      persona: Persona;
      runId: string;
      files: TaskFileSnapshot;
      feedback: string | undefined;
    },
    turnTexts: readonly string[]
  ): PersonaOutcome {
    const { record, persona, runId, feedback } = input;
    const headRef = this.currentHead(record.state);
    if (headRef !== undefined) {
      record.updateRun(runId, { headRef });
    }
    const result = this.finish({ ...input, turnTexts });
    if (result.kind === 'pass') {
      const read = (name: string) => this.deps.store.readTaskFile(record.taskId, name);
      record.updateRun(runId, { delivery: deliveryOf(persona.writes, { feedback, read }) });
    }

    return result;
  }

  /** Current worktree HEAD sha on a change task; undefined if unavailable. */
  private currentHead(task: TaskState): string | undefined {
    if (task.kind !== 'change') {
      return undefined;
    }
    try {
      return this.deps.git.revParse(this.deps.paths.absolute(task.worktree), 'HEAD');
    } catch {
      return undefined;
    }
  }

  /**
   * Messages that arrived after the agent's final turn belong to the session that just ran, so they are sent there
   * before the stage result moves the task on. A pause, stop or interrupt ends delivery; the driver handles it. A failed
   * delivery also ends it without changing the stage result: the messages go back to the channel for the driver's hand-over.
   * They go back too when their run reaches a limit, which is returned: the stage runs again in a new session, which
   * never saw them. Once the task limit is reached, none is taken.
   */
  private async deliverLateMessages(input: LateDelivery): Promise<LimitHit | undefined> {
    const { record, channel } = input;

    for (;;) {
      const spent = taskLimitHit(record.state, this.deps.config.workflow) !== undefined;
      if (spent || record.halted || channel.control() !== 'continue') {
        return undefined;
      }
      const messages = channel.takeMessages();
      if (messages.length === 0) {
        return undefined;
      }

      try {
        const text = messages.join('\n\n');
        const { outcome, limit } = await this.deps.personaRuns.chat({ ...input, text, late: true });
        if (outcome.stopped) {
          channel.returnUndelivered({ texts: messages });

          return limit;
        }
        if (outcome.resumeFailure !== undefined) {
          channel.returnUndelivered({ texts: messages, reason: RESUME_FAILURE_REASONS[outcome.resumeFailure] });

          return undefined;
        }
        if (limit !== undefined) {
          channel.returnUndelivered({ texts: messages, reason: limitText(limit) });

          return limit;
        }
      } catch (error) {
        channel.returnUndelivered({ texts: messages, reason: (error as Error).message });

        return undefined;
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
    const { verdict, needsHuman, size, risk, flags } = signals;
    record.updateRun(input.runId, { verdict, needsHuman, size, risk, flags });
    if (size !== undefined) {
      record.update(task => ({ ...task, size: withSizeSignal(task.size, size) }));
    }
    if (risk !== undefined && findStage(this.deps.config.workflow, input.stage)?.scoresRisk === true) {
      record.update(task => ({ ...task, risk }));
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

  /** The limit a late message's run reached; none when the session is unknown. */
  private async lateLimit(
    input: Omit<LateDelivery, 'sessionId'> & { sessionId: string | undefined }
  ): Promise<LimitHit | undefined> {
    const { sessionId } = input;

    return sessionId === undefined ? undefined : this.deliverLateMessages({ ...input, sessionId });
  }

  /**
   * The worktree HEAD sha of this stage and persona's previous completed run, when that commit is still a strict
   * ancestor of current HEAD (so `git diff <FAC_PREV_HEAD>..HEAD` is a clean incremental diff).
   */
  private previousHead(task: TaskState, stage: string, persona: string): string | undefined {
    const prev = task.runs.findLast(
      candidate =>
        candidate.stage === stage &&
        candidate.kind === 'persona' &&
        candidate.persona === persona &&
        candidate.headRef !== undefined
    )?.headRef;

    if (prev === undefined) {
      return undefined;
    }
    const current = this.currentHead(task);
    if (current === undefined || current === prev) {
      return undefined;
    }
    try {
      const worktree = this.deps.paths.absolute(task.worktree);

      return this.deps.git.isAncestor(worktree, { ancestor: prev, descendant: current }) ? prev : undefined;
    } catch {
      return undefined;
    }
  }

  private promptFor(
    stage: JudgedRunInput['stage'],
    input: { persona: Persona; feedback?: string },
    { record, touched }: StageRun
  ): BuiltPrompt {
    const { persona, feedback } = input;
    const task = record.state;
    // claude lets a persona with fewer permissions run exactly vars.check, so a longer command would be denied.
    const hasScopes = persona.permissions === 'full' && needScopeChecks(touched);
    const prevHead = this.previousHead(task, stage.name, persona.name);
    const baseEnv = this.deps.commandEnv(task, hasScopes);
    const env = prevHead === undefined ? baseEnv : { ...baseEnv, FAC_PREV_HEAD: prevHead };

    return personaPrompt(this.deps, {
      persona,
      stage,
      task,
      env,
      gateFile: gateFileFor(stage, persona.name),
      sizeCap: sizeCapOf(stage),
      feedback,
      scopes: touched.scopes,
    });
  }

  /**
   * The result of a run that ended without finishing its work: stopped, failed or cut short by a limit. Undefined when
   * the run finished, so its turns are judged.
   */
  private settle(
    { outcome, limit }: FinishedPersonaRun,
    { persona, place }: { persona: Persona; place: { taskId: string; stage: string } }
  ): PersonaResult | undefined {
    const cutShort = outcome.stopped || outcome.exitCode !== 0 || outcome.budgetReached === true;
    if (limit !== undefined && cutShort) {
      return limitResult(limit, place);
    }
    if (outcome.stopped) {
      return { result: { kind: 'stopped' }, written: undefined };
    }
    if (outcome.exitCode !== 0) {
      const reason = `${persona.name} exited with code ${outcome.exitCode}`;

      return { result: { kind: 'error', reason }, written: undefined };
    }

    return undefined;
  }

  /** The task files before the run; a repeated delivery keeps the outputs it already wrote. */
  private snapshot(
    record: TaskRecord,
    input: { stage: string; persona: Persona; feedback: string | undefined; revising: boolean }
  ): { files: TaskFileSnapshot; repeated: ReturnType<typeof repeatedDelivery> } {
    const { stage, persona, feedback } = input;

    // A reply asks for a change, even one with the same words as the last.
    const repeated = input.revising
      ? undefined
      : repeatedDelivery(record.state.runs, { stage, persona: persona.name, feedback });

    const read = (name: string) => this.deps.store.readTaskFile(record.taskId, name);
    const kept = repeated === undefined ? [] : keptOutputs(repeated, read);
    const files = TaskFileSnapshot.take(this.deps.store, record.taskId, { names: personaOutputs(persona), kept });

    return { files, repeated };
  }

  /**
   * Resumed sessions receive a compact feedback message instead of re-sending the full firstMessage. When the saved
   * session is missing, the full prompt runs once more in a new session, unless a pause, a stop or an interrupt came
   * in or a limit was reached.
   */
  private async start(
    {
      stage,
      persona,
      round,
      resumeSessionId,
      note,
      feedback,
      newFeedback,
    }: JudgedRunInput & { persona: Persona; feedback?: string; newFeedback: boolean },
    run: StageRun
  ): Promise<FinishedPersonaRun> {
    const { record, channel } = run;
    const { personaRuns } = this.deps;
    const fullPrompt = this.promptFor(stage, { persona, feedback }, run);

    const prompt: BuiltPrompt =
      resumeSessionId === undefined
        ? fullPrompt
        : {
            systemPrompt: fullPrompt.systemPrompt,
            firstMessage: buildResumeMessage({
              stage,
              taskDir: this.deps.paths.taskDir(record.taskId),
              gateFile: gateFileFor(stage, persona.name),
              feedback,
            }),
          };

    const input = { record, channel, stage: stage.name, persona, round, newFeedback };

    const attempt = await personaRuns.run({ ...input, prompt, resumeSessionId, note });

    const halted = record.halted || channel.control() !== 'continue';
    if (attempt.outcome.resumeFailure !== 'session-missing' || attempt.limit !== undefined || halted) {
      return attempt;
    }

    return personaRuns.run({ ...input, prompt: fullPrompt, note: NEW_SESSION_NOTE });
  }
}

function limitResult(hit: LimitHit, place: { taskId: string; stage: string }): PersonaResult {
  return { result: { kind: 'limit', note: limitNote(hit, place) }, written: undefined };
}
