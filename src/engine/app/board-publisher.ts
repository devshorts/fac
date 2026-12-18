import type { GroupProcess, ProcessLauncher } from '../../process/process-launcher.js';

import { type CollectedOutput, collectOutput } from '../../process/collected-output.js';
import { FactoryError } from '../errors.js';

export const BOARDS_NOT_PUBLISHED_PREFIX = 'Boards not published: ';

const PUBLISH_PROMPT = [
  'Publish the design boards of this folder as one private artifact that is a canvas of all of them.',
  'gate.json lists the board names in artifact.boards; each board is the file design/<name>.dc.html, and',
  'design/canvas.json gives its title and position. When artifact.json exists, update the artifact at its url',
  'instead of creating another one. Change no board and do not share the artifact with anyone. End with exactly',
  'one line: CANVAS: <url> with the https://claude.ai/ url of the artifact, or FAILED: <reason> in one short',
  'sentence when you cannot publish it.',
].join('\n');

const CLAUDE_ARGS = [
  '-p',
  PUBLISH_PROMPT,
  '--model',
  'sonnet',
  '--permission-mode',
  'dontAsk',
  '--allowedTools',
  'Read,Glob,Artifact,mcp__claude-artifacts',
];

const CLAUDE_ENV = { CLAUDE_CODE_ARTIFACT: '1', CLAUDE_CODE_ARTIFACT_AUTO_OPEN: '0' };

const FAILED_PREFIX = 'FAILED: ';
const CANVAS_PREFIX = 'CANVAS: ';
const CANVAS_URL_PREFIX = 'https://claude.ai/';

export type PublishReply = { kind: 'canvas'; url: string } | { kind: 'failed'; reason: string };

/**
 * Last non-blank line (right-trimmed): "FAILED: r" -> failed r; else exitCode != 0 -> failed (last line, or
 * "claude exited with code N"); "CANVAS: https://claude.ai/..." -> canvas; else failed "claude gave no canvas link".
 */
export function parsePublishReply(output: { stdout: string; exitCode: number }): PublishReply {
  const last = output.stdout
    .split('\n')
    .map(line => line.trimEnd())
    .filter(line => line !== '')
    .at(-1);

  if (last?.startsWith(FAILED_PREFIX) === true) {
    return { kind: 'failed', reason: last.slice(FAILED_PREFIX.length) };
  }
  if (output.exitCode !== 0) {
    return { kind: 'failed', reason: last ?? `claude exited with code ${output.exitCode}` };
  }
  const url = last?.startsWith(CANVAS_PREFIX) === true ? last.slice(CANVAS_PREFIX.length) : undefined;

  return url?.startsWith(CANVAS_URL_PREFIX) === true
    ? { kind: 'canvas', url }
    : { kind: 'failed', reason: 'claude gave no canvas link' };
}

export type BoardPublishOutcome =
  | { kind: 'noBoards' }
  | { kind: 'published'; url: string; stage: string | undefined; claude: CollectedOutput }
  /** claude is undefined when claude never ran. */
  | { kind: 'failed'; reason: string; claude: CollectedOutput | undefined };

export interface BoardPublisherDeps {
  launcher: ProcessLauncher;
}

export interface BoardPublishRequest {
  taskDir: string;
  /** Records the canvas url; returns the stage whose gate it marked published. */
  record: (url: string) => string | undefined;
}

/** Asks claude to publish a task's design boards as one canvas artifact, and records the canvas it reports. */
export class BoardPublisher {
  constructor(private readonly deps: BoardPublisherDeps) {}

  async publish(request: BoardPublishRequest): Promise<BoardPublishOutcome> {
    const child = this.startClaude(request.taskDir);
    if (child === undefined) {
      return { kind: 'failed', reason: 'claude is not installed', claude: undefined };
    }
    child.stdin.on('error', () => undefined);
    child.stdin.end();
    const claude = await collectOutput(child);
    const reply = parsePublishReply(claude);
    if (reply.kind === 'failed') {
      return { ...reply, claude };
    }

    try {
      return { kind: 'published', url: reply.url, stage: request.record(reply.url), claude };
    } catch (error) {
      if (error instanceof FactoryError) {
        return { kind: 'failed', reason: 'fac could not record the canvas link', claude };
      }
      throw error;
    }
  }

  private startClaude(taskDir: string): GroupProcess | undefined {
    try {
      return this.deps.launcher.spawn('claude', CLAUDE_ARGS, { cwd: taskDir, env: CLAUDE_ENV });
    } catch (error) {
      if (error instanceof FactoryError) {
        return undefined;
      }
      throw error;
    }
  }
}
