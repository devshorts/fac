import path from 'node:path';
import { it as base, describe, expect, onTestFinished } from 'vitest';

import { BuiltCli } from '../../testing/built-cli.js';
import { GateFixture } from '../../testing/gate-fixture.js';
import { PublishClaudeStub, SYSTEM_PATH } from '../../testing/publish-claude-stub.js';
import { ShippedConfig } from '../../testing/shipped-config.js';
import { StageScriptRepo } from '../../testing/stage-script-repo.js';
import { packageDefaultsDir } from '../init.js';

const CANVAS = 'https://claude.ai/artifact/abc';
const STAGE = 'design';

const it = base
  .extend('packageRoot', { scope: 'worker' }, () => path.dirname(packageDefaultsDir()))
  .extend('cli', { scope: 'file' }, ({ packageRoot }, { onCleanup }) => {
    const cli = BuiltCli.build(packageRoot);

    onCleanup(() => {
      cli.remove();
    });

    return cli;
  });

function taskRepo(cli: BuiltCli): StageScriptRepo {
  const repo = StageScriptRepo.create({
    branch: 'factory/T-001-a',
    files: { 'notes.md': 'note\n' },
    cliArgv: cli.argv,
  });

  onTestFinished(() => {
    repo.remove();
  });

  return repo;
}

function claude(options: { output: string; exitCode?: number }): PublishClaudeStub {
  const stub = PublishClaudeStub.create(options);

  onTestFinished(() => {
    stub.remove();
  });

  return stub;
}

describe('the shipped command that publishes boards before the gate', () => {
  it('runs one fac command', () => {
    const run = ShippedConfig.beforeGate(ShippedConfig.load(), STAGE).run.trim();

    expect(run).not.toContain('\n');
    expect(run).toContain('publish-boards');

    for (const shellLogic of ['case', '()', 'sed']) {
      expect(run).not.toContain(shellLogic);
    }
  });

  it('records the canvas claude published', async ({ cli }) => {
    const repo = taskRepo(cli);
    const stub = claude({ output: `Published every board.\n\nCANVAS: ${CANVAS}` });
    repo.waitAtGate(GateFixture.boardsGate(STAGE));

    const result = await repo.runBeforeGate(STAGE, stub.path());

    expect(result).toMatchObject({ exitCode: 0, stopped: false });
    expect(repo.readTaskJson('artifact.json')).toMatchObject({ url: CANVAS });
    expect(repo.readTaskJson('gate.json')).toMatchObject({ artifact: { published: CANVAS } });
    expect(stub.calls().join('\n')).toContain('--permission-mode dontAsk');
  });

  it.for([
    {
      name: 'claude says why it could not publish',
      output: 'I tried.\nFAILED: artifacts are off for this account',
      exitCode: 0,
      reason: 'artifacts are off for this account',
    },
    { name: 'claude fails', output: 'Please run /login', exitCode: 1, reason: 'Please run /login' },
    { name: 'claude fails without a word', output: '', exitCode: 3, reason: 'claude exited with code 3' },
    { name: 'claude ends without a link', output: 'Done.', exitCode: 0, reason: 'claude gave no canvas link' },
    {
      name: 'the link is not on claude.ai',
      output: 'CANVAS: https://evil.example/x',
      exitCode: 0,
      reason: 'claude gave no canvas link',
    },
    {
      name: 'the link is not the last line',
      output: `CANVAS: ${CANVAS}\nThen it broke.`,
      exitCode: 0,
      reason: 'claude gave no canvas link',
    },
  ])('fails with one line when $name', async ({ output, exitCode, reason }, { cli }) => {
    const repo = taskRepo(cli);
    repo.waitAtGate(GateFixture.boardsGate(STAGE));

    const result = await repo.runBeforeGate(STAGE, claude({ output, exitCode }).path());

    expect(result.exitCode).toBe(1);
    expect(result.tail.at(-1)).toBe(`Boards not published: ${reason}`);
    expect(repo.readTaskJson('artifact.json')).toBeUndefined();
  });

  it('fails with one line when claude is not installed', async ({ cli }) => {
    const repo = taskRepo(cli);
    repo.waitAtGate(GateFixture.boardsGate(STAGE));

    const result = await repo.runBeforeGate(STAGE, SYSTEM_PATH);

    expect(result.exitCode).toBe(1);
    expect(result.tail).toEqual(['Boards not published: claude is not installed']);
  });

  it('leaves a gate without boards alone', async ({ cli }) => {
    const repo = taskRepo(cli);
    const stub = claude({ output: `CANVAS: ${CANVAS}` });
    repo.waitAtGate(GateFixture.validGate(STAGE));

    const result = await repo.runBeforeGate(STAGE, stub.path());

    expect(result).toMatchObject({ exitCode: 0, tail: [] });
    expect(stub.calls()).toEqual([]);
  });
});
