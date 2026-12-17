import { describe, expect, it } from 'vitest';

import { processEnvironment } from '../env/process.environment.js';
import { systemEnv } from '../env/runtime-env.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { OllamaRunner } from './ollama-runner.js';
import { RunRequestFactory } from './testing/run-request-factory.js';

const BASE_URL = 'http://gpu-box:11434';
const MODEL = 'qwen3-coder:30b';

function runner(claudePath: string): OllamaRunner {
  const launcher = new NodeProcessLauncher({
    environment: { ...processEnvironment(), ANTHROPIC_API_KEY: 'sk-real', ANTHROPIC_BASE_URL: 'https://example.com' },
  });

  return new OllamaRunner({ launcher, env: systemEnv, claudePath, baseUrl: BASE_URL });
}

/** A stand-in for claude that reports a result with `text`, a shell expression, and a price. */
function claudeStub(factory: RunRequestFactory, text: string): string {
  return factory.writeScript(
    'claude',
    `read -r line\nprintf '{"type":"result","result":"%s","total_cost_usd":0.5,"usage":{"input_tokens":7}}\\n' "${text}"`
  );
}

describe('OllamaRunner', () => {
  it('points claude at the Ollama server and replaces the Anthropic credentials', async () => {
    const factory = RunRequestFactory.forTest();
    const stub = claudeStub(factory, '$ANTHROPIC_BASE_URL $ANTHROPIC_AUTH_TOKEN [$ANTHROPIC_API_KEY]');

    const outcome = await runner(stub).run(factory.create({ model: MODEL }));

    expect(outcome.turnTexts).toEqual([`${BASE_URL} ollama []`]);
  });

  it('runs every claude model alias and the auto mode classifier on the local model', async () => {
    const factory = RunRequestFactory.forTest();
    const names = ['OPUS', 'SONNET', 'HAIKU', 'FABLE'].map(alias => `$ANTHROPIC_DEFAULT_${alias}_MODEL`);
    const stub = claudeStub(factory, [...names, '$CLAUDE_CODE_AUTO_MODE_MODEL'].join(' '));

    const outcome = await runner(stub).run(factory.create({ model: MODEL }));

    expect(outcome.turnTexts).toEqual([Array.from({ length: 5 }, () => MODEL).join(' ')]);
  });

  it('passes the model to claude and records no cost for local tokens', async () => {
    const factory = RunRequestFactory.forTest();

    const outcome = await runner(claudeStub(factory, '$*')).run(factory.create({ model: MODEL }));

    expect(outcome.turnTexts[0]).toContain(`--model ${MODEL}`);
    expect(outcome).toMatchObject({ exitCode: 0, sessionCostUsd: 0, tokens: { inputTokens: 7 } });
  });

  it('passes no budget to claude, which prices local tokens as its own', async () => {
    const factory = RunRequestFactory.forTest();

    const outcome = await runner(claudeStub(factory, '$*')).run(factory.create({ model: MODEL, maxCostUsd: 1 }));

    expect(outcome.turnTexts[0]).toContain(`--model ${MODEL}`);
    expect(outcome.turnTexts[0]).not.toContain('--max-budget-usd');
  });

  it('rejects a run without a model', async () => {
    const factory = RunRequestFactory.forTest();

    await expect(runner('claude').run(factory.create())).rejects.toThrow(
      'runner ollama needs a model: any tag from "ollama list"'
    );
  });

  it('resumes a session in a terminal against the same server and model', () => {
    expect(runner('claude').interactiveArgv('s-1', 'fac T-001 plan (planner)', MODEL)).toEqual([
      'env',
      `ANTHROPIC_BASE_URL=${BASE_URL}`,
      'ANTHROPIC_AUTH_TOKEN=ollama',
      'ANTHROPIC_API_KEY=',
      `ANTHROPIC_DEFAULT_OPUS_MODEL=${MODEL}`,
      `ANTHROPIC_DEFAULT_SONNET_MODEL=${MODEL}`,
      `ANTHROPIC_DEFAULT_HAIKU_MODEL=${MODEL}`,
      `ANTHROPIC_DEFAULT_FABLE_MODEL=${MODEL}`,
      `CLAUDE_CODE_AUTO_MODE_MODEL=${MODEL}`,
      'claude',
      '--resume',
      's-1',
      '--name',
      'fac T-001 plan (planner)',
      '--model',
      MODEL,
    ]);
  });
});
