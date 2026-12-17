import os from 'node:os';

import type { RunnerKind } from '../config/schema.js';
import type { RuntimeEnv } from '../env/runtime-env.js';
import type { ProcessLauncher } from '../process/process-launcher.js';
import type { AgentRunner } from './runner.js';

import { resolveAgyPath } from './agy-protocol.js';
import { AgyRunner } from './agy-runner.js';
import { ClaudeRunner } from './claude-runner.js';
import { OllamaRunner } from './ollama-runner.js';

export interface RunnerRegistryOptions {
  launcher: ProcessLauncher;
  env: RuntimeEnv;
  pathEnv: string | undefined;
  /** Workflow.ollamaUrl. */
  ollamaUrl: string;
  claudePath?: string;
  /** Defaults to the first agy on PATH, else ~/.local/bin/agy. */
  agyPath?: string;
}

function defaultAgyPath(pathEnv = ''): string {
  return resolveAgyPath({ pathEnv, home: os.homedir() });
}

export function createRunners(options: RunnerRegistryOptions): Record<RunnerKind, AgentRunner> {
  const { launcher, env } = options;

  return {
    claude: new ClaudeRunner({ launcher, env, claudePath: options.claudePath }),
    agy: new AgyRunner({ launcher, env, agyPath: options.agyPath ?? defaultAgyPath(options.pathEnv) }),
    ollama: new OllamaRunner({ launcher, env, claudePath: options.claudePath, baseUrl: options.ollamaUrl }),
  };
}
