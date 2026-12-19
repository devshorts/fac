import path from 'node:path';

import type { FactoryConfig, Persona, RunnerKind, Stage } from '../config/schema.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { GitService } from '../git/git-service.js';
import type { ShellRunner } from '../process/process-launcher.js';
import type { AgentRunner, RunControl, RunOutcome } from '../runners/runner.js';

import { personaForStage } from '../config/personas/stage-persona.js';
import { personaEntries, runLimitsOf, sizeCapOf } from '../config/schema.js';
import { checkCommandOf } from '../config/stages/check-command.js';
import { launchModel } from '../config/stages/low-effort.js';
import { RunClock } from '../engine/driver/limits/run-limits.js';
import { buildCommandEnv } from '../engine/driver/stage/command-env.js';
import { FactoryError } from '../engine/errors.js';
import { buildPrompt } from '../engine/prompts/prompt.js';
import { agentSessionName } from '../tasks/agent-session.js';
import { gateFileFor } from '../tasks/gate-questions.js';
import { CaseSandbox, type CaseVars } from './case-sandbox.js';

export interface PersonaCaseRunnerDeps {
  /** Checkout whose repository has the cases' base commits. */
  readonly repoRoot: string;
  readonly config: FactoryConfig;
  readonly runners: Readonly<Record<RunnerKind, AgentRunner>>;
  readonly shell: ShellRunner;
  readonly git: Pick<GitService, 'unifiedDiff'>;
  readonly env: RuntimeEnv;
  readonly environment: NodeJS.ProcessEnv;
}

export interface CaseRequest {
  readonly vars: CaseVars;
  /** Absolute folder of the case. */
  readonly caseDir: string;
  /** Replaces the persona's own. */
  readonly model?: string;
  /** Absolute folder for the raw logs. */
  readonly logDir: string;
  /** Read while the run is live; stop ends it. */
  readonly control: () => RunControl;
}

export interface CaseResult {
  /** One section per task file it wrote, then its diff, the verify result and its final message. */
  readonly output: string;
  readonly costUsd: number | undefined;
}

interface CaseRun extends CaseRequest {
  readonly persona: Persona;
  readonly stage: Stage;
  readonly sandbox: CaseSandbox;
  readonly workflow: FactoryConfig['workflow'];
  readonly commandEnv: Record<string, string>;
}

function section(title: string, body: string): string {
  return `# ${title}\n\n${body}`;
}

/** Runs a persona on a case with the prompt, runner, setup and limits that its stage gives it in a real task. */
export class PersonaCaseRunner {
  constructor(private readonly deps: PersonaCaseRunnerDeps) {}

  /** Rejects when the run does not finish, which says nothing about the persona's answer. */
  async run(request: CaseRequest): Promise<CaseResult> {
    const { vars, caseDir } = request;
    const { config, env, environment, repoRoot } = this.deps;
    const { persona, stage } = this.staged(vars.persona);
    const workflow = { ...config.workflow, vars: { ...config.workflow.vars, ...vars.factoryVars } };
    const clock = new RunClock(env, runLimitsOf(workflow, stage.name).maxMinutes);

    const sandbox = await CaseSandbox.create({
      repoRoot,
      caseDir,
      base: vars.base,
      stage: stage.name,
      env: environment,
    });

    try {
      return await this.runIn({
        ...request,
        persona,
        stage,
        sandbox,
        workflow,
        commandEnv: buildCommandEnv({ task: sandbox.task, workflow, paths: sandbox.paths, cliArgv: ['fac'] }),
        control: () => clock.control(request.control()),
      });
    } finally {
      await sandbox.dispose();
    }
  }

  private async agent(run: CaseRun): Promise<RunOutcome> {
    const { persona, stage, sandbox, workflow, model, logDir, control } = run;

    const outcome = await this.deps.runners[persona.runner].run({
      ...buildPrompt({
        persona,
        stage,
        task: sandbox.task,
        taskDir: sandbox.taskDir,
        worktree: sandbox.worktree,
        readsPresent: new Map(persona.reads.map(name => [name, sandbox.supplied.has(name)])),
        config: this.deps.config,
        env: run.commandEnv,
        gateFile: gateFileFor(stage, persona.name),
        sizeCap: sizeCapOf(stage),
      }),
      cwd: sandbox.worktree,
      ...launchModel(persona, false),
      ...(model === undefined ? {} : { model }),
      maxCostUsd: runLimitsOf(workflow, stage.name).maxCostUsd,
      permissions: persona.permissions,
      claudeFullMode: workflow.claudeFullMode,
      claudeExtensions: workflow.claudeExtensions,
      allowedTools: persona.allowedTools,
      addDirs: [sandbox.taskDir],
      checkCommand: persona.runsCheck ? checkCommandOf(workflow.vars) : undefined,
      sessionName: agentSessionName({ taskId: sandbox.task.id, stage: stage.name, persona: persona.name }),
      logPath: path.join(logDir, 'agent.jsonl'),
      channel: { takeMessages: () => [], control },
      onSessionId: () => undefined,
    });

    if (outcome.stopped || outcome.budgetReached === true || outcome.exitCode !== 0) {
      const limit = outcome.budgetReached === true ? ' at its cost limit' : '';

      throw new FactoryError(`${persona.name} ended${limit} with code ${outcome.exitCode}; see ${logDir}`);
    }

    return outcome;
  }

  private async runIn(run: CaseRun): Promise<CaseResult> {
    const { persona, sandbox, vars, workflow } = run;
    if (workflow.setup !== undefined && (persona.permissions === 'full' || vars.verify !== undefined)) {
      const { exitCode, tail } = await this.shell(workflow.setup, run);
      if (exitCode !== 0) {
        throw new FactoryError(`Setup failed: ${tail.join('\n')}`);
      }
    }

    const { turnTexts, sessionCostUsd } = await this.agent(run);
    const sections = (await sandbox.writtenFiles()).map(([name, content]) => section(`FILE: ${name}`, content));

    const diff = await this.deps.git.unifiedDiff({
      cwd: sandbox.worktree,
      from: sandbox.startCommit,
      to: { kind: 'worktree' },
    });

    if (diff !== '') {
      sections.push(section('CHANGES', diff));
    }
    if (vars.verify !== undefined) {
      await sandbox.revealHiddenFiles();
      const { exitCode, tail } = await this.shell(vars.verify, run);
      sections.push(section(`VERIFY: exit code ${exitCode}`, tail.join('\n')));
    }
    sections.push(section('FINAL MESSAGE', turnTexts.at(-1) ?? ''));

    return { output: sections.join('\n\n'), costUsd: sessionCostUsd };
  }

  private async shell(command: string, { sandbox, commandEnv, logDir, control }: CaseRun) {
    const outcome = await this.deps.shell.run({
      command,
      cwd: sandbox.worktree,
      env: commandEnv,
      logPath: path.join(logDir, 'commands.jsonl'),
      shouldStop: () => control() === 'stop',
    });

    if (outcome.stopped) {
      throw new FactoryError(`Stopped while running ${command}`);
    }

    return outcome;
  }

  /** The persona as the first stage that lists it runs it. */
  private staged(name: string): { persona: Persona; stage: Stage } {
    const { workflow, personas } = this.deps.config;

    for (const stage of workflow.stages) {
      const entry = personaEntries(stage).find(candidate => candidate.persona === name);
      const persona = entry && personaForStage(personas, entry);
      if (persona !== undefined) {
        return { persona, stage };
      }
    }

    throw new FactoryError(`No stage in .factory/factory.yaml runs a persona named "${name}"`);
  }
}
