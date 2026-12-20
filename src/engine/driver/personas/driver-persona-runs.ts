import type { FactoryConfig, Persona, RunnerKind } from '../../../config/schema.js';
import type { RuntimeEnv } from '../../../env/runtime-env.js';
import type { TimerScheduler } from '../../../env/timer-scheduler.js';
import type { FactoryPaths } from '../../../paths/factory-paths.js';
import type { AgentRunner, RunChannel, RunOutcome } from '../../../runners/runner.js';
import type { NewInput } from '../../../tasks/task-state.js';
import type { BuiltPrompt } from '../../engine-contracts.js';
import type { TaskRecord } from '../driver-task-record.js';

import { personaForStage, type PersonaOverrides } from '../../../config/personas/stage-persona.js';
import { personaEntries, runLimitsOf } from '../../../config/schema.js';
import { checkCommandOf } from '../../../config/stages/check-command.js';
import { escalationStep } from '../../../config/stages/escalation.js';
import { escalatedLaunch, launchModel, type LaunchSettings } from '../../../config/stages/low-effort.js';
import { RunLog } from '../../../runners/run-log.js';
import { agentSessionName } from '../../../tasks/agent-session.js';
import { FactoryError } from '../../errors.js';
import { fixesOnLowEffort } from '../../transitions/repair/low-effort-fix.js';
import { findStage } from '../../workflow/stage-lookup.js';
import { runCostUsd } from '../limits/run-cost.js';
import { costLimitHit, type LimitHit, limitText, runBudgetUsd, RunClock } from '../limits/run-limits.js';
import { UsageWindow } from '../limits/usage-window.js';
import { lastStageSession, type StageSession, stageSessions } from '../stage/stage-session.js';

export interface PersonaRunDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  runners: Record<RunnerKind, AgentRunner>;
  env: RuntimeEnv;
  timers: TimerScheduler;
}

export interface PersonaRunInput {
  record: TaskRecord;
  channel: RunChannel;
  stage: string;
  persona: Persona;
  /** Folder of the scope the run reviews; absent for every other run. */
  scope?: string;
  /** The round of a stage with several personas; absent for any other stage. */
  round?: number;
  prompt: BuiltPrompt;
  resumeSessionId?: string;
  /** A fac remark about why this run started: first line of the run log and start of RunRecord.note. */
  note?: string;
  /** The prompt holds feedback that no earlier delivery answers; see NewInputSchema. */
  newFeedback?: boolean;
}

export interface FinishedPersonaRun {
  runId: string;
  outcome: RunOutcome;
  /** The limit the run, or its task with it, reached; the run may still have finished its work. */
  limit?: LimitHit;
}

/** A run between its start and its end. */
interface LiveRun {
  runId: string;
  clock: RunClock;
  /** What it may spend; undefined without a cost limit. */
  budgetUsd: number | undefined;
  /** RunRecord.newInput as the run started. */
  newInput: NewInput | undefined;
}

/** Starts one persona run, keeping its RunRecord in task.runs current from start to end. */
export class PersonaRuns {
  get undeliveredMessages(): readonly string[] {
    return [...new Set(this.pendingDeliveries.values())];
  }

  private readonly pendingDeliveries = new Map<string, string>();

  constructor(private readonly deps: PersonaRunDeps) {}

  /** Resumes a finished session with one user turn; the state of the task is left to the caller. */
  async chat(
    input: Omit<PersonaRunInput, 'newFeedback' | 'prompt' | 'resumeSessionId'> & {
      text: string;
      sessionId: string;
      late?: boolean;
    }
  ): Promise<FinishedPersonaRun> {
    const { text, sessionId, late, ...run } = input;
    if (late) {
      this.pendingDeliveries.set(sessionId, text);
    }

    const prompt = { systemPrompt: input.persona.prompt, firstMessage: text };

    const finished = await this.launch({ ...run, prompt, resumeSessionId: sessionId }, 'chat');
    const { outcome, limit } = finished;
    if (
      late &&
      !outcome.stopped &&
      outcome.resumeFailure === undefined &&
      limit === undefined &&
      outcome.exitCode === 0
    ) {
      this.pendingDeliveries.delete(sessionId);
    }

    return finished;
  }

  clearDeliveries(): void {
    this.pendingDeliveries.clear();
  }

  /** The stage's persona with the stage's reads and writes (config/personas/stage-persona.ts). */
  forStage(stage: PersonaOverrides): Persona {
    const persona = personaForStage(this.deps.config.personas, stage);
    if (persona === undefined) {
      throw new FactoryError(`Persona "${stage.persona}" is not defined; add .factory/personas/${stage.persona}.yaml`);
    }

    return persona;
  }

  /** Session of the most recent run of this stage that has one. */
  lastSession(record: TaskRecord, stage: string): StageSession | undefined {
    return lastStageSession(record.state.runs, stage);
  }

  persona(name: string): Persona {
    return this.forStage({ persona: name });
  }

  run(input: PersonaRunInput): Promise<FinishedPersonaRun> {
    return this.launch(input, input.newFeedback === true ? 'feedback' : undefined);
  }

  /** The sessions of the stage's latest round (stage-session.ts). */
  sessions(record: TaskRecord, stage: string): StageSession[] {
    return stageSessions(record.state.runs, stage);
  }

  private async attempt(
    input: PersonaRunInput,
    window: UsageWindow,
    settings: LaunchSettings & { newInput: NewInput | undefined }
  ): Promise<FinishedPersonaRun> {
    const { record, persona } = input;
    const { workflow } = this.deps.config;
    const { runner, model, effort, escalatedAfter, newInput } = settings;

    const started = record.startRun({
      stage: input.stage,
      kind: 'persona',
      persona: persona.name,
      ...(input.scope === undefined ? {} : { scope: input.scope }),
      round: input.round,
      runner,
      model,
      effort,
      escalatedAfter,
      sessionId: input.resumeSessionId,
      note: input.note,
      newInput,
    });

    try {
      if (input.note !== undefined) {
        new RunLog(started.logPath, this.deps.env).appendNote(input.note);
      }

      let runNote = input.note;

      const available = await window.wait(input.channel, note => {
        runNote = runNote === undefined ? note : [runNote, note].join('\n');
        record.updateRun(started.runId, { note: runNote });
        new RunLog(started.logPath, this.deps.env).appendNote(note);
      });

      const live: LiveRun = {
        runId: started.runId,
        clock: new RunClock(this.deps.env, runLimitsOf(workflow, input.stage).maxMinutes),
        budgetUsd: runBudgetUsd(record.state, workflow, input.stage),
        newInput,
      };

      if (!available) {
        return this.finish({ ...input, note: runNote }, live, {
          sessionId: undefined,
          exitCode: 143,
          turnTexts: [],
          stopped: true,
          tokens: undefined,
          sessionCostUsd: undefined,
        });
      }

      const outcome = await this.deps.runners[runner].run({
        cwd: this.deps.paths.absolute(record.state.worktree),
        systemPrompt: input.prompt.systemPrompt,
        firstMessage: input.prompt.firstMessage,
        model,
        effort,
        maxCostUsd: live.budgetUsd,
        permissions: persona.permissions,
        claudeFullMode: workflow.claudeFullMode,
        claudeExtensions: workflow.claudeExtensions,
        allowedTools: persona.allowedTools,
        addDirs: [this.deps.paths.taskDir(record.taskId)],
        checkCommand: persona.runsCheck ? checkCommandOf(workflow.vars) : undefined,
        resumeSessionId: input.resumeSessionId,
        sessionName: agentSessionName({
          taskId: record.taskId,
          stage: input.stage,
          persona: persona.name,
          scope: input.scope,
        }),
        logPath: started.logPath,
        channel: this.liveChannel(input, live),
        onSessionId: sessionId => {
          record.updateRun(started.runId, { sessionId });
        },
      });

      return this.finish({ ...input, note: runNote }, live, outcome);
    } catch (error) {
      record.endRun(started.runId, { exitCode: null });
      throw error;
    }
  }

  /** Ends the run's record, then compares what the run took with the limits, since the task's cost includes it. */
  private finish(input: PersonaRunInput, live: LiveRun, outcome: RunOutcome): FinishedPersonaRun {
    const { record, stage } = input;
    const { runId, clock, budgetUsd } = live;
    const notes = [input.note, outcome.note].filter(note => note !== undefined);
    const session = outcome.sessionId === undefined ? {} : { sessionId: outcome.sessionId };

    const costUsd = runCostUsd({
      sessionCostUsd: outcome.sessionCostUsd,
      resumedSessionId: input.resumeSessionId,
      runId,
      runs: record.state.runs,
    });

    record.endRun(runId, {
      ...session,
      exitCode: outcome.exitCode,
      ...outcome.tokens,
      ...(costUsd === undefined ? {} : { costUsd }),
      ...(notes.length === 0 ? {} : { note: notes.join('\n') }),
    });

    const spend = { stage, costUsd, budgetUsd, budgetReached: outcome.budgetReached === true };
    const limit = clock.hit() ?? costLimitHit(record.state, this.deps.config.workflow, spend);
    if (limit === undefined) {
      return { runId, outcome };
    }
    record.updateRun(runId, { note: [...notes, limitText(limit)].join('\n') });

    return { runId, outcome, limit };
  }

  private async launch(input: PersonaRunInput, newInput: NewInput | undefined): Promise<FinishedPersonaRun> {
    const settings = this.launchSettings(input);
    const window = new UsageWindow(this.deps, settings.runner);

    const channel: RunChannel = {
      control: () => (input.record.halted ? 'stop' : input.channel.control()),
      takeMessages: () => input.channel.takeMessages(),
    };

    const original = { ...input, channel };
    let attemptInput = original;

    for (;;) {
      const finished = await this.attempt(attemptInput, window, { ...settings, newInput });
      const { outcome, limit } = finished;
      if (outcome.stopped || outcome.exitCode === 0) {
        return finished;
      }

      const scheduled = outcome.retryAtMs !== undefined && window.recordReset(outcome.retryAtMs);
      if (limit !== undefined || channel.control() !== 'continue') {
        return finished;
      }

      if (outcome.resumeFailure === 'session-missing' && attemptInput.resumeSessionId !== original.resumeSessionId) {
        attemptInput = original;
        continue;
      }
      if (!scheduled) {
        return finished;
      }

      if (outcome.sessionId !== undefined && outcome.resumeFailure === undefined) {
        attemptInput = {
          ...original,
          resumeSessionId: outcome.sessionId,
          prompt: {
            ...original.prompt,
            firstMessage: 'Continue the task. Check existing work before repeating actions.',
          },
        };
      }
    }
  }

  /** A session lives in the runner that started it, so resuming one after the runner changed keeps that run's settings. */
  private launchSettings(input: PersonaRunInput): LaunchSettings {
    const { record, persona, resumeSessionId } = input;
    const settings = this.stageSettings(record, input.stage, persona);

    const owner = record.state.runs.findLast(
      run => resumeSessionId !== undefined && run.sessionId === resumeSessionId && run.runner !== undefined
    );

    if (owner?.runner === undefined || owner.runner === settings.runner) {
      return settings;
    }

    return { runner: owner.runner, model: owner.model, effort: owner.effort };
  }

  /** The run's channel, which also stops the run when its time is up and records that it took a message. */
  private liveChannel({ record, channel }: PersonaRunInput, { runId, clock, newInput }: LiveRun): RunChannel {
    return {
      control: () => clock.control(channel.control()),
      takeMessages: () => {
        const messages = channel.takeMessages();
        if (messages.length > 0 && newInput === undefined) {
          record.updateRun(runId, { newInput: 'message' });
        }

        return messages;
      },
    };
  }

  /** The escalation step the stage has reached, else the persona's own or low-effort settings. */
  private stageSettings(record: TaskRecord, stageName: string, persona: Persona): LaunchSettings {
    const stage = findStage(this.deps.config.workflow, stageName);
    const entry = stage && personaEntries(stage).find(candidate => candidate.persona === persona.name);
    const step = escalationStep(entry?.escalate, record.state.stageFailures?.[stageName] ?? 0);
    if (step !== undefined) {
      return { ...escalatedLaunch(persona, step), escalatedAfter: step.after };
    }

    return { runner: persona.runner, ...launchModel(persona, fixesOnLowEffort(record.state, stageName)) };
  }
}
