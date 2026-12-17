import { describe, expect, it } from 'vitest';

import type { RuntimeEnv } from '../env/runtime-env.js';

import { createRunners } from './runner-registry.js';
import { ScriptedProcessLauncher } from './testing/scripted-process.js';

const OLLAMA_URL = 'http://gpu-box:11434';
const FIXED_TIME = new Date('2026-01-01T00:00:00Z');
const env: RuntimeEnv = { now: () => FIXED_TIME, uuid: () => 'id' };

describe('createRunners', () => {
  it('returns one runner per kind keyed by its kind', () => {
    const runners = createRunners({
      launcher: new ScriptedProcessLauncher(() => undefined),
      env,
      pathEnv: undefined,
      ollamaUrl: OLLAMA_URL,
      agyPath: '/opt/agy',
    });

    expect(runners.claude.kind).toBe('claude');
    expect(runners.agy.kind).toBe('agy');
    expect(runners.ollama.kind).toBe('ollama');
    expect(runners.ollama.interactiveArgv('s', 'n', 'm')).toContain(`ANTHROPIC_BASE_URL=${OLLAMA_URL}`);
    expect(runners.agy.interactiveArgv('c', 'fac T-001 plan (planner)')).toEqual(['/opt/agy', '--conversation', 'c']);
  });

  it('resolves an agy path when none is given', () => {
    const runners = createRunners({
      launcher: new ScriptedProcessLauncher(() => undefined),
      env,
      pathEnv: undefined,
      ollamaUrl: OLLAMA_URL,
    });

    expect(runners.agy.interactiveArgv('c', 'fac T-001 plan (planner)')[0]).toMatch(/agy$/);
  });
});
