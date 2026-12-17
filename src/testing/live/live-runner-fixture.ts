import fs from 'node:fs';
import path from 'node:path';

import type { RunnerKind } from '../../config/schema.js';
import type { AgentRunner, RunChannel, RunRequest } from '../../runners/runner.js';

import { processEnvironment } from '../../env/process.environment.js';
import { type RuntimeEnv, systemEnv } from '../../env/runtime-env.js';
import { NodeProcessLauncher } from '../../process/node-process-launcher.js';
import { createRunners } from '../../runners/runner-registry.js';
import { RunRequestFactory } from '../../runners/testing/run-request-factory.js';
import { LIVE_MODELS, type LiveRunnerKind } from './live-cli.js';
import { RecordingProcessLauncher } from './recording-process-launcher.js';

const LIVE_SYSTEM_PROMPT = 'You are a test agent. Follow the instructions exactly and keep replies short.';
/** No live suite runs ollama; an unreachable host makes an accidental use fail loudly. */
export const UNUSED_OLLAMA_URL = 'http://ollama.invalid';
const LIVE_POLL_MS = 200;
const LIVE_KILL_GRACE_MS = 2000;

export interface LiveRunInput {
  firstMessage: string;
  /** Default: the factory's ScriptedChannel. */
  channel?: RunChannel;
  resumeSessionId?: string;
  maxCostUsd?: number;
  /** Run log file name under <dir>/runs. Default 'run-1.jsonl'. Distinct names keep two runs' logs apart. */
  logName?: string;
}

export interface LiveCliPaths {
  claude?: string;
  agy?: string;
}

/**
 * Real runners over a RecordingProcessLauncher(NodeProcessLauncher). cwd and taskDir sit under the realpath of the
 * factory's temp dir because claude's --add-dir permission check compares against the paths in the prompt, and
 * macOS links /var to /private/var. Claude keys sessions by project dir, so a resumed run must reuse this fixture.
 */
export class LiveRunnerFixture {
  /** Agent working directory. */
  readonly cwd: string;
  readonly launcher = new RecordingProcessLauncher(
    new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: LIVE_KILL_GRACE_MS })
  );
  readonly requests = new RunRequestFactory();
  /** Stands in for the task folder; passed as addDirs[0]. */
  readonly taskDir: string;
  private readonly runners: Record<RunnerKind, AgentRunner>;

  private constructor(private readonly paths: LiveCliPaths) {
    const root = fs.realpathSync(this.requests.dir);
    this.cwd = path.join(root, 'work');
    this.taskDir = path.join(root, 'task');
    fs.mkdirSync(this.cwd);
    fs.mkdirSync(this.taskDir);

    this.runners = createRunners({
      launcher: this.launcher,
      env: systemEnv,
      pathEnv: processEnvironment().PATH,
      ollamaUrl: UNUSED_OLLAMA_URL,
      claudePath: paths.claude,
      agyPath: paths.agy,
    });
  }

  /** paths come from LiveCli.requirePath(); only the kind under test is required. */
  static create(paths: LiveCliPaths): LiveRunnerFixture {
    return new LiveRunnerFixture(paths);
  }

  async dispose(): Promise<void> {
    await this.launcher.killAll();
    this.requests.cleanup();
  }

  logPathFor(logName: string): string {
    return path.join(this.requests.dir, 'runs', logName);
  }

  request(kind: LiveRunnerKind, input: LiveRunInput): RunRequest {
    return this.requests.create({
      cwd: this.cwd,
      addDirs: [this.taskDir],
      model: LIVE_MODELS[kind],
      permissions: 'task-files',
      systemPrompt: LIVE_SYSTEM_PROMPT,
      pollMs: LIVE_POLL_MS,
      logPath: this.logPathFor(input.logName ?? 'run-1.jsonl'),
      firstMessage: input.firstMessage,
      channel: input.channel ?? this.requests.channel,
      ...(input.maxCostUsd === undefined ? {} : { maxCostUsd: input.maxCostUsd }),
      ...(input.resumeSessionId === undefined ? {} : { resumeSessionId: input.resumeSessionId }),
    });
  }

  runner(kind: LiveRunnerKind): AgentRunner {
    if (this.paths[kind] === undefined) {
      throw new Error(`LiveRunnerFixture: created without a ${kind} path`);
    }

    return this.runners[kind];
  }

  taskFile(name: string): string {
    return path.join(this.taskDir, name);
  }
}

/** A token the model cannot guess, e.g. NOTE-1A2B3C4D. */
export function liveToken(env: RuntimeEnv, prefix: string): string {
  return `${prefix}-${env.uuid().slice(0, 8).toUpperCase()}`;
}
