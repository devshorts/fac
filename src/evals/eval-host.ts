import type { RunnerKind } from '../config/schema.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { GitService } from '../git/git-service.js';
import type { ProcessLauncher } from '../process/process-launcher.js';
import type { AgentRunner, RunControl } from '../runners/runner.js';

import { processEnvironment } from '../env/process.environment.js';
import { systemEnv } from '../env/runtime-env.js';
import { CliGitService } from '../git/cli-git-service.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { ClaudeRunner } from '../runners/claude-runner.js';
import { createRunners } from '../runners/runner-registry.js';

/** What a promptfoo provider needs from the machine. promptfoo constructs providers itself, so they default to it. */
export interface EvalHost {
  readonly git: GitService;
  readonly env: RuntimeEnv;
  readonly environment: NodeJS.ProcessEnv;
  readonly launcher: ProcessLauncher;
  /** Runs the judge. */
  readonly claude: AgentRunner;
  readonly runners: (ollamaUrl: string) => Readonly<Record<RunnerKind, AgentRunner>>;
}

/** The part of promptfoo's call options that fac reads. */
export interface CallOptions {
  readonly abortSignal?: AbortSignal;
}

export function systemEvalHost(): EvalHost {
  const environment = processEnvironment();
  const launcher = new NodeProcessLauncher({ environment });

  return {
    git: new CliGitService(environment),
    env: systemEnv,
    environment,
    launcher,
    claude: new ClaudeRunner({ launcher, env: systemEnv }),
    runners: ollamaUrl => createRunners({ launcher, env: systemEnv, pathEnv: environment.PATH, ollamaUrl }),
  };
}

/** promptfoo aborts its calls on Ctrl-C. */
export function controlOf(options: CallOptions | undefined): () => RunControl {
  return () => (options?.abortSignal?.aborted === true ? 'stop' : 'continue');
}
