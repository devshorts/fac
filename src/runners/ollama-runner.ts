import type { RunnerKind } from '../config/schema.js';
import type { AgentRunner, ChatLogParser, RunOutcome, RunRequest, ToolCallParser } from './runner.js';

import { OLLAMA_MODEL_RULE } from '../config/schema.js';
import { FactoryError } from '../engine/errors.js';
import { ClaudeRunner, type ClaudeRunnerOptions } from './claude-runner.js';

export interface OllamaRunnerOptions extends Omit<ClaudeRunnerOptions, 'processEnv'> {
  /** The Ollama server, e.g. http://localhost:11434. */
  baseUrl: string;
}

/** The claude model names that claude may pick by itself; Ollama knows none of them. */
const MODEL_VARIABLES = [
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_DEFAULT_FABLE_MODEL',
  'CLAUDE_CODE_AUTO_MODE_MODEL',
];

/** See https://docs.ollama.com/integrations/claude-code; Ollama ignores the token, but claude needs one. */
function ollamaEnv(baseUrl: string, model: string): Record<string, string> {
  return {
    ANTHROPIC_BASE_URL: baseUrl,
    ANTHROPIC_AUTH_TOKEN: 'ollama',
    ANTHROPIC_API_KEY: '',
    ...Object.fromEntries(MODEL_VARIABLES.map(name => [name, model])),
  };
}

function requireModel(model: string | undefined): string {
  if (model === undefined) {
    throw new FactoryError(OLLAMA_MODEL_RULE);
  }

  return model;
}

/** Runs the claude CLI against the Anthropic-compatible API of an Ollama server. */
export class OllamaRunner implements AgentRunner {
  readonly kind: RunnerKind = 'ollama';
  private readonly claude: ClaudeRunner;

  constructor(private readonly options: OllamaRunnerOptions) {
    this.claude = new ClaudeRunner(options);
  }

  chatParser(): ChatLogParser {
    return this.claude.chatParser();
  }

  formatLogLine(raw: string): string | undefined {
    return this.claude.formatLogLine(raw);
  }

  interactiveArgv(sessionId: string, sessionName: string, model?: string): string[] {
    const localModel = requireModel(model);
    const variables = Object.entries(ollamaEnv(this.options.baseUrl, localModel));

    return [
      'env',
      ...variables.map(([name, value]) => `${name}=${value}`),
      ...this.claude.interactiveArgv(sessionId, sessionName),
      '--model',
      localModel,
    ];
  }

  /** claude prices the tokens of a model it does not know as if Anthropic had served them, so no budget or cost holds. */
  async run({ maxCostUsd: _budget, ...request }: RunRequest): Promise<RunOutcome> {
    const processEnv = ollamaEnv(this.options.baseUrl, requireModel(request.model));
    const outcome = await new ClaudeRunner({ ...this.options, processEnv }).run(request);

    return { ...outcome, sessionCostUsd: outcome.sessionCostUsd === undefined ? undefined : 0 };
  }

  toolCallParser(): ToolCallParser {
    return this.claude.toolCallParser();
  }
}
