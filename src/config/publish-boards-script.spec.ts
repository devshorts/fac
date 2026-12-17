import { describe, expect, it, onTestFinished } from 'vitest';

import { BuiltCli } from '../testing/built-cli.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { PublishClaudeStub, SYSTEM_PATH } from '../testing/publish-claude-stub.js';
import { StageScriptRepo } from '../testing/stage-script-repo.js';

const CANVAS = 'https://claude.ai/artifact/abc';
const STAGE = 'design';

/** fac as the script calls it when it must not call it. */
const NO_FAC = ['false'];

function taskRepo(cliArgv: readonly string[] = NO_FAC): StageScriptRepo {
  const repo = StageScriptRepo.create({ branch: 'factory/T-001-a', files: { 'notes.md': 'note\n' }, cliArgv });

  onTestFinished(() => {
    repo.remove();
  });

  return repo;
}

function builtCli(): BuiltCli {
  const cli = BuiltCli.build();

  onTestFinished(() => {
    cli.remove();
  });

  return cli;
}

function claude(options: { output: string; exitCode?: number }): PublishClaudeStub {
  const stub = PublishClaudeStub.create(options);

  onTestFinished(() => {
    stub.remove();
  });

  return stub;
}

describe('the shipped command that publishes boards before the gate', () => {
  it('records the canvas claude published', async () => {
    const repo = taskRepo(builtCli().argv);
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
  ])('fails with one line when $name', async ({ output, exitCode, reason }) => {
    const repo = taskRepo();
    repo.waitAtGate(GateFixture.boardsGate(STAGE));

    const result = await repo.runBeforeGate(STAGE, claude({ output, exitCode }).path());

    expect(result.exitCode).toBe(1);
    expect(result.tail.at(-1)).toBe(`Boards not published: ${reason}`);
    expect(repo.readTaskJson('artifact.json')).toBeUndefined();
  });

  it('fails with one line when claude is not installed', async () => {
    const repo = taskRepo();
    repo.waitAtGate(GateFixture.boardsGate(STAGE));

    const result = await repo.runBeforeGate(STAGE, SYSTEM_PATH);

    expect(result.exitCode).toBe(1);
    expect(result.tail).toEqual(['Boards not published: claude is not installed']);
  });

  it('leaves a gate without boards alone', async () => {
    const repo = taskRepo();
    const stub = claude({ output: `CANVAS: ${CANVAS}` });
    repo.waitAtGate(GateFixture.validGate(STAGE));

    const result = await repo.runBeforeGate(STAGE, stub.path());

    expect(result).toMatchObject({ exitCode: 0, tail: [] });
    expect(stub.calls()).toEqual([]);
  });
});
