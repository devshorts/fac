import type { ApiProvider, ProviderResponse } from 'promptfoo';

import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

import { errorMessage } from '../engine/errors.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { type CallOptions, controlOf, type EvalHost, systemEvalHost } from './eval-host.js';

const OptionsSchema = z.object({ config: z.object({ basePath: z.string(), model: z.string() }) });
const ChatSchema = z.array(z.object({ role: z.string(), content: z.string() }));

/** promptfoo sends its grading prompt as a JSON list of chat messages. */
function splitChat(prompt: string): { systemPrompt: string; firstMessage: string } {
  const messages = ChatSchema.parse(JSON.parse(prompt));

  const textOf = (wanted: boolean): string =>
    messages
      .filter(({ role }) => (role === 'system') === wanted)
      .map(({ content }) => content)
      .join('\n\n');

  return { systemPrompt: textOf(true), firstMessage: textOf(false) };
}

/** Lets promptfoo's llm-rubric ask its question through the Claude CLI, so that judging needs no API key of its own. */
export default class JudgeProvider implements ApiProvider {
  private readonly settings: z.infer<typeof OptionsSchema>['config'];

  constructor(
    options: unknown,
    private readonly host: EvalHost = systemEvalHost()
  ) {
    this.settings = OptionsSchema.parse(options).config;
  }

  async callApi(prompt: string, _context?: unknown, options?: CallOptions): Promise<ProviderResponse> {
    try {
      const { claude, env, git } = this.host;
      const { evalRunsDir } = new FactoryPaths(git.mainRepoRoot(this.settings.basePath));

      const outcome = await claude.run({
        ...splitChat(prompt),
        // Outside any checkout, so that no CLAUDE.md of a repo reaches the judge.
        cwd: os.tmpdir(),
        model: this.settings.model,
        permissions: 'none',
        claudeFullMode: 'auto',
        claudeExtensions: false,
        allowedTools: [],
        addDirs: [],
        checkCommand: undefined,
        sessionName: 'fac eval judge',
        logPath: path.join(evalRunsDir, 'logs', 'judge', `${env.uuid()}.jsonl`),
        channel: { takeMessages: () => [], control: controlOf(options) },
        onSessionId: () => undefined,
      });

      if (outcome.stopped || outcome.exitCode !== 0) {
        return { error: `The judge ended with code ${outcome.exitCode}` };
      }

      return { output: outcome.turnTexts.at(-1) ?? '', cost: outcome.sessionCostUsd };
    } catch (error) {
      return { error: errorMessage(error) };
    }
  }

  id(): string {
    return `fac judge:${this.settings.model}`;
  }
}
