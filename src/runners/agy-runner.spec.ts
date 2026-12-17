import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { RuntimeEnv } from '../env/runtime-env.js';
import type { AgentRunner } from './runner.js';

import { processEnvironment } from '../env/process.environment.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { requiredValue } from '../testing/required-value.js';
import { AgyRunner } from './agy-runner.js';
import { readFixture, RunRequestFactory } from './testing/run-request-factory.js';
import { type ScriptedProcess, ScriptedProcessLauncher } from './testing/scripted-process.js';

/** More than any OS pipe buffer, so an undrained stderr pipe blocks the writer. */
const FLOOD_STDERR = "head -c 1048576 /dev/zero | tr '\\0' x >&2";

const FIXED_TIME = new Date('2026-01-01T00:00:00Z');
const env: RuntimeEnv = { now: () => FIXED_TIME, uuid: () => 'unused' };
const FIXTURE_TEXT = '## Findings\n\n1. High: the plan skips migrations.\n\nVERDICT: FAIL';

function responseLine(text: string): string {
  return JSON.stringify({
    event: 'step_update',
    step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: text },
  });
}

function playFixture(child: ScriptedProcess): void {
  readFixture('agy-turn.ndjson').forEach(line => {
    child.emit(line);
  });

  child.exit(0);
}

describe('AgyRunner', () => {
  let factory: RunRequestFactory;

  beforeEach(() => {
    factory = new RunRequestFactory();
  });

  afterEach(() => {
    factory.cleanup();
  });

  it('runs one turn with the system prompt prepended and records the conversation id', async () => {
    const launcher = new ScriptedProcessLauncher(playFixture);

    const outcome = await new AgyRunner({ launcher, env, agyPath: '/opt/agy' }).run(factory.create());

    const child = launcher.spawnedAt(0);
    expect(outcome).toEqual({ sessionId: 'conv-7f3a9c21', exitCode: 0, turnTexts: [FIXTURE_TEXT], stopped: false });
    expect(child.command).toBe('/opt/agy');
    expect(child.args.slice(0, 2)).toEqual(['-p', 'You are the planner.\n\nWrite plan.md.']);
    expect(child.args).not.toContain('--conversation');
    expect(child.stdinEnded).toBe(true);
    expect(factory.sessionIds).toEqual(['conv-7f3a9c21']);
    expect(factory.logLines()).toEqual(readFixture('agy-turn.ndjson'));
  });

  it('sends messages that arrived during a turn as the next turn of the conversation', async () => {
    const launcher = new ScriptedProcessLauncher((child, index) => {
      if (index === 0) {
        factory.channel.queueMessage('first note');
        factory.channel.queueMessage('second note');
        playFixture(child);

        return;
      }
      child.emit(responseLine('noted'));
      child.exit(0);
    });

    const outcome = await new AgyRunner({ launcher, env }).run(factory.create());

    const followUp = launcher.spawnedAt(1);
    expect(launcher.spawned).toHaveLength(2);
    expect(followUp.args.slice(0, 2)).toEqual(['-p', 'first note\n\nsecond note']);
    expect(followUp.args).toEqual(expect.arrayContaining(['--conversation', 'conv-7f3a9c21']));
    expect(outcome.turnTexts).toEqual([FIXTURE_TEXT, 'noted']);
  });

  it('records no usage for the recorded turn without a result event', async () => {
    const outcome = await new AgyRunner({ launcher: new ScriptedProcessLauncher(playFixture), env }).run(
      factory.create()
    );

    expect(outcome.tokens).toBeUndefined();
    expect(outcome.sessionCostUsd).toBeUndefined();
  });

  it('sums the result tokens of every turn', async () => {
    const launcher = new ScriptedProcessLauncher((child, index) => {
      if (index === 0) {
        factory.channel.queueMessage('and the tests');
      }

      readFixture('agy-result.ndjson').forEach(line => {
        child.emit(line);
      });

      child.exit(0);
    });

    const outcome = await new AgyRunner({ launcher, env }).run(factory.create());

    expect(launcher.spawned).toHaveLength(2);
    expect(outcome.tokens).toEqual({ inputTokens: 107150, outputTokens: 3734, cacheReadTokens: 229224 });
    expect(outcome.sessionCostUsd).toBeUndefined();
  });

  it('on pause finishes the current turn and leaves pending messages', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      factory.channel.queueControl('pause');
      factory.channel.queueMessage('later');

      setTimeout(() => {
        playFixture(child);
      }, 30);
    });

    const outcome = await new AgyRunner({ launcher, env }).run(factory.create());

    expect(launcher.spawned).toHaveLength(1);
    expect(outcome).toMatchObject({ turnTexts: [FIXTURE_TEXT], stopped: false });
    expect(factory.channel.messages).toEqual(['later']);
  });

  it('kills the turn on stop', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      child.emit(requiredValue(readFixture('agy-turn.ndjson')[0], 'first line of agy-turn.ndjson'));
      factory.channel.queueControl('stop');
    });

    const outcome = await new AgyRunner({ launcher, env }).run(factory.create());

    expect(outcome).toEqual({ sessionId: 'conv-7f3a9c21', exitCode: 143, turnTexts: [], stopped: true });
    expect(launcher.spawnedAt(0).killed).toBe(true);
  });

  it('resumes a conversation without repeating the system prompt', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      child.emit(JSON.stringify({ event: 'init', conversation_id: 'conv-old' }));
      child.emit(responseLine('revised'));
      child.exit(0);
    });

    const outcome = await new AgyRunner({ launcher, env }).run(
      factory.create({ resumeSessionId: 'conv-old', firstMessage: 'Revise it.' })
    );

    const child = launcher.spawnedAt(0);
    expect(child.args.slice(0, 2)).toEqual(['-p', 'Revise it.']);
    expect(child.args).toEqual(expect.arrayContaining(['--conversation', 'conv-old']));
    expect(factory.sessionIds).toEqual(['conv-old']);
    expect(outcome).toEqual({ sessionId: 'conv-old', exitCode: 0, turnTexts: ['revised'], stopped: false });
  });

  it.each([
    { exitCode: 2, reported: 2 },
    { exitCode: 0, reported: 1 },
  ])('reports a resume that exits $exitCode without an event as not started', async ({ exitCode, reported }) => {
    factory.channel.queueMessage('pending');

    const launcher = new ScriptedProcessLauncher(child => {
      child.exit(exitCode);
    });

    const outcome = await new AgyRunner({ launcher, env }).run(factory.create({ resumeSessionId: 'conv-old' }));

    expect(launcher.spawned).toHaveLength(1);

    expect(outcome).toEqual({
      sessionId: 'conv-old',
      exitCode: reported,
      turnTexts: [],
      stopped: false,
      resumeFailure: 'not-started',
    });

    expect(factory.channel.messages).toEqual(['pending']);
  });

  it('stops looping after a failed turn even with messages pending, reporting no session before init', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      factory.channel.queueMessage('pending');
      child.exit(2);
    });

    const outcome = await new AgyRunner({ launcher, env }).run(factory.create());

    expect(launcher.spawned).toHaveLength(1);
    expect(outcome).toEqual({ sessionId: undefined, exitCode: 2, turnTexts: [''], stopped: false });
  });

  it('finishes a real process that writes more to stderr than a pipe holds', async () => {
    const init = JSON.stringify({ event: 'init', conversation_id: 'conv-1' });

    const agyPath = factory.writeScript(
      'agy',
      [FLOOD_STDERR, `echo '${init}'`, `echo '${responseLine('done')}'`].join('\n')
    );

    const outcome = await new AgyRunner({
      launcher: new NodeProcessLauncher({ environment: processEnvironment() }),
      env,
      agyPath,
    }).run(factory.create());

    expect(outcome).toEqual({ sessionId: 'conv-1', exitCode: 0, turnTexts: ['done'], stopped: false });
  });

  it('builds the interactive argv without a session name and formats log lines', () => {
    const runner: AgentRunner = new AgyRunner({
      launcher: new ScriptedProcessLauncher(() => undefined),
      env,
      agyPath: '/opt/agy',
    });

    expect(runner.interactiveArgv('conv-1', 'fac T-001 build (builder)')).toEqual([
      '/opt/agy',
      '--conversation',
      'conv-1',
    ]);

    expect(runner.formatLogLine(responseLine('hello'))).toBe('hello');
  });
});
