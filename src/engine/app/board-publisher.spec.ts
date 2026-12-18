import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import { processEnvironment } from '../../env/process.environment.js';
import { NodeProcessLauncher } from '../../process/node-process-launcher.js';
import { PublishClaudeStub, SYSTEM_PATH } from '../../testing/publish-claude-stub.js';
import { FactoryError } from '../errors.js';
import { BoardPublisher, parsePublishReply } from './board-publisher.js';

const CANVAS = 'https://claude.ai/artifact/abc';

describe('parsePublishReply', () => {
  it.for([
    { name: 'a canvas link', stdout: `Done.\nCANVAS: ${CANVAS}`, exitCode: 0, reply: { kind: 'canvas', url: CANVAS } },
    {
      name: 'trailing blank lines and spaces',
      stdout: `CANVAS: ${CANVAS}  \n\n  \n`,
      exitCode: 0,
      reply: { kind: 'canvas', url: CANVAS },
    },
    {
      name: 'FAILED before the exit code',
      stdout: 'FAILED: artifacts are off',
      exitCode: 1,
      reply: { kind: 'failed', reason: 'artifacts are off' },
    },
    {
      name: 'a failing exit with output',
      stdout: 'Please run /login\n',
      exitCode: 1,
      reply: { kind: 'failed', reason: 'Please run /login' },
    },
    {
      name: 'a failing exit without output',
      stdout: '',
      exitCode: 2,
      reply: { kind: 'failed', reason: 'claude exited with code 2' },
    },
    {
      name: 'a link that is not https',
      stdout: 'CANVAS: http://claude.ai/x',
      exitCode: 0,
      reply: { kind: 'failed', reason: 'claude gave no canvas link' },
    },
    {
      name: 'a link that is not the last line',
      stdout: `CANVAS: ${CANVAS}\nThen it broke.`,
      exitCode: 0,
      reply: { kind: 'failed', reason: 'claude gave no canvas link' },
    },
  ])('reads $name', ({ stdout, exitCode, reply }) => {
    expect(parsePublishReply({ stdout, exitCode })).toEqual(reply);
  });
});

function taskDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-board-publisher-'));

  onTestFinished(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return dir;
}

function claude(options: { output: string; exitCode?: number }): PublishClaudeStub {
  const stub = PublishClaudeStub.create(options);

  onTestFinished(() => {
    stub.remove();
  });

  return stub;
}

function publisher(searchPath: string): BoardPublisher {
  const launcher = new NodeProcessLauncher({ environment: { ...processEnvironment(), PATH: searchPath } });

  return new BoardPublisher({ launcher });
}

describe('BoardPublisher', () => {
  it('records the canvas claude published', async () => {
    const stub = claude({ output: `Published.\nCANVAS: ${CANVAS}` });
    const recorded: string[] = [];

    const outcome = await publisher(stub.path()).publish({
      taskDir: taskDir(),
      record: url => {
        recorded.push(url);

        return 'design';
      },
    });

    expect(outcome).toMatchObject({ kind: 'published', url: CANVAS, stage: 'design' });
    expect(recorded).toEqual([CANVAS]);

    expect(stub.calls().join('\n')).toContain(
      '--model sonnet --permission-mode dontAsk --allowedTools Read,Glob,Artifact,mcp__claude-artifacts'
    );
  });

  it('fails with the reason claude gave and records nothing', async () => {
    const stub = claude({ output: 'FAILED: artifacts are off' });
    const recorded: string[] = [];

    const outcome = await publisher(stub.path()).publish({
      taskDir: taskDir(),
      record: url => {
        recorded.push(url);

        return undefined;
      },
    });

    expect(outcome).toMatchObject({ kind: 'failed', reason: 'artifacts are off' });
    expect(recorded).toEqual([]);
  });

  it('fails when claude is not installed', async () => {
    const outcome = await publisher(SYSTEM_PATH).publish({ taskDir: taskDir(), record: () => undefined });

    expect(outcome).toEqual({ kind: 'failed', reason: 'claude is not installed', claude: undefined });
  });

  it('fails when fac cannot record the canvas', async () => {
    const stub = claude({ output: `CANVAS: ${CANVAS}` });

    const outcome = await publisher(stub.path()).publish({
      taskDir: taskDir(),
      record: () => {
        throw new FactoryError('No task T-404');
      },
    });

    expect(outcome).toMatchObject({ kind: 'failed', reason: 'fac could not record the canvas link' });
  });
});
