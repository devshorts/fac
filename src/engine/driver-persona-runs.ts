import type { FactoryConfig, Persona, RunnerKind } from '../config/schema.js';
import type { FactoryPaths } from '../paths/factory-paths.js';
import type { AgentRunner, RunChannel, RunOutcome } from '../runners/runner.js';
import type { NewInput } from '../tasks/task-state.js';
import type { TaskRecord } from './driver-task-record.js';
import type { BuiltPrompt } from './engine-contracts.js';

import { checkCommandOf } from '../config/check-command.js';
import { escalationStep } from '../config/escalation.js';
import { escalatedLaunch, launchModel, type LaunchSettings } from '../config/low-effort.js';
import { personaEntries } from '../config/schema.js';
import { personaForStage, type PersonaOverrides } from '../config/stage-persona.js';
import { RunLog } from '../runners/run-log.js';
import { agentSessionName } from '../tasks/agent-session.js';
import { FactoryError } from './errors.js';
import { fixesOnLowEffort } from './low-effort-fix.js';
import { runCostUsd } from './run-cost.js';
import { findStage } from './stage-lookup.js';
import { lastStageSession, type StageSession, stageSessions } from './stage-session.js';

export interface PersonaRunDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  runners: Record<RunnerKind, AgentRunner>;
}

export interface PersonaRunInput {
  record: TaskRecord;
  channel: RunChannel;
  stage: string;
  persona: Persona;
  /** The round of a stage with several personas; absent for any other stage. */
  round?: number;
  prompt: BuiltPrompt;
  resumeSessionId?: string;
  /** A fac remark about why this run started: first line of the run log and start of RunRecord.note. */
  note?: string;
  /** Start of RunRecord.newInput; a message taken during the run sets it when absent. */
  newInput?: NewInput;
}

export interface FinishedPersonaRun {
  runId: string;
  outcome: RunOutcome;
}

/** Starts one persona run, keeping its RunRecord in task.runs current from start to end. */
export class PersonaRuns {
  constructor(private readonly deps: PersonaRunDeps) {}

  /** Resumes a finished session with one user turn; the state of the task is left to the caller. */
  chat(
    input: Omit<PersonaRunInput, 'newInput' | 'prompt' | 'resumeSessionId'> & { text: string; sessionId: string }
  ): Promise<FinishedPersonaRun> {
    const { text, sessionId, ...run } = input;
    const prompt = { systemPrompt: input.persona.prompt, firstMessage: text };

    return this.run({ ...run, prompt, resumeSessionId: sessionId, newInput: 'chat' });
  }

  /** The stage's persona with the stage's reads and writes (config/stage-persona.ts). */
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

  async run(input: PersonaRunInput): Promise<FinishedPersonaRun> {
    const { record, persona } = input;
    const { runner, model, effort, escalatedAfter } = this.launchSettings(input);

    const started = record.startRun({
      stage: input.stage,
      kind: 'persona',
      persona: persona.name,
      round: input.round,
      runner,
      model,
      effort,
      escalatedAfter,
      sessionId: input.resumeSessionId,
      note: input.note,
      newInput: input.newInput,
    });

    try {
      if (input.note !== undefined) {
        new RunLog(started.logPath).appendNote(input.note);
      }

      const outcome = await this.deps.runners[runner].run({
        cwd: this.deps.paths.absolute(record.state.worktree),
        systemPrompt: input.prompt.systemPrompt,
        firstMessage: input.prompt.firstMessage,
        model,
        effort,
        permissions: persona.permissions,
        claudeFullMode: this.deps.config.workflow.claudeFullMode,
        claudeExtensions: this.deps.config.workflow.claudeExtensions,
        allowedTools: persona.allowedTools,
        addDirs: [this.deps.paths.taskDir(record.taskId)],
        checkCommand: persona.runsCheck ? checkCommandOf(this.deps.config.workflow.vars) : undefined,
        resumeSessionId: input.resumeSessionId,
        sessionName: agentSessionName({ taskId: record.taskId, stage: input.stage, persona: persona.name }),
        logPath: started.logPath,
        channel: this.markingChannel(input, started.runId),
        onSessionId: sessionId => {
          record.updateRun(started.runId, { sessionId });
        },
      });

      const notes = [input.note, outcome.note].filter(note => note !== undefined);
      const session = outcome.sessionId === undefined ? {} : { sessionId: outcome.sessionId };

      const costUsd = runCostUsd({
        sessionCostUsd: outcome.sessionCostUsd,
        resumedSessionId: input.resumeSessionId,
        runId: started.runId,
        runs: record.state.runs,
      });

      record.endRun(started.runId, {
        ...session,
        exitCode: outcome.exitCode,
        ...outcome.tokens,
        ...(costUsd === undefined ? {} : { costUsd }),
        ...(notes.length === 0 ? {} : { note: notes.join('\n') }),
      });

      return { runId: started.runId, outcome };
    } catch (error) {
      record.endRun(started.runId, { exitCode: null });
      throw error;
    }
  }

  /** The sessions of the stage's latest round (stage-session.ts). */
  sessions(record: TaskRecord, stage: string): StageSession[] {
    return stageSessions(record.state.runs, stage);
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

  /** The run's channel, which also records that the run took a message. */
  private markingChannel({ record, channel, newInput }: PersonaRunInput, runId: string): RunChannel {
    return {
      control: () => channel.control(),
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
