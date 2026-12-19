import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RuntimeEnv } from '../env/runtime-env.js';

import { processEnvironment } from '../env/process.environment.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { ManualTimerScheduler } from '../testing/manual-timer-scheduler.js';
import { requiredValue } from '../testing/required-value.js';
import { ClaudeRunner, exitGraceNote } from './claude-runner.js';
import { readFixture, RunRequestFactory } from './testing/run-request-factory.js';
import { type ScriptedProcess, ScriptedProcessLauncher } from './testing/scripted-process.js';

/** More than any OS pipe buffer, so an undrained stderr pipe blocks the writer. */
const FLOOD_STDERR = "head -c 1048576 /dev/zero | tr '\\0' x >&2";

const SESSION = '11111111-2222-4333-8444-555555555555';
const FIXED_TIME = new Date('2026-01-01T00:00:00Z');
const env: RuntimeEnv = { now: () => FIXED_TIME, uuid: () => SESSION };

function initLine(sessionId: string = SESSION): string {
  return JSON.stringify({ type: 'system', subtype: 'init', session_id: sessionId });
}

function assistantLine(text: string): string {
  return JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] }, session_id: SESSION });
}

function resultLine(text: string, sessionId: string = SESSION): string {
  return JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sessionId });
}

function failedStartLine(reason?: string): string {
  return JSON.stringify({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    session_id: 'old-session',
    ...(reason === undefined ? {} : { startup_failure_reason: reason }),
  });
}

const HOOK_LINE = JSON.stringify({ type: 'system', subtype: 'hook_started', session_id: 'old-session' });
const MISSING_SESSION_LINE = requiredValue(readFixture('claude-missing-session.ndjson')[0], 'missing-session line');

function errorResultLine(text: string): string {
  return JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: true,
    api_error_status: 429,
    result: text,
    session_id: SESSION,
  });
}

const BUDGET_RESULT_LINE = JSON.stringify({
  type: 'result',
  subtype: 'error_max_budget_usd',
  is_error: true,
  total_cost_usd: 2.6,
  usage: { input_tokens: 7 },
  session_id: SESSION,
});

const KEEP_ALIVE = JSON.stringify({ type: 'keep_alive' });

function sentTexts(child: ScriptedProcess): unknown[] {
  return child.stdinLines.map(line => (JSON.parse(line) as { message: { content: unknown } }).message.content);
}

function exitOnStdinEnd(child: ScriptedProcess): void {
  child.onStdinEnd(() => {
    child.exit(0);
  });
}

function onNthMessage(child: ScriptedProcess, handlers: Array<() => void>): void {
  let count = 0;

  child.onStdinLine(() => {
    handlers[count]?.();
    count += 1;
  });
}

describe('ClaudeRunner', () => {
  let factory: RunRequestFactory;

  beforeEach(() => {
    factory = new RunRequestFactory();
  });

  afterEach(() => {
    factory.cleanup();
  });

  it('runs one turn in a preassigned session, closes stdin after the result and logs every line', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          [initLine(), assistantLine('working'), resultLine('done')].forEach(line => {
            child.emit(line);
          });
        },
      ]);

      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    const child = launcher.spawnedAt(0);
    expect(outcome).toEqual({ sessionId: SESSION, exitCode: 0, turnTexts: ['done'], stopped: false });
    expect(factory.sessionIds).toEqual([SESSION]);
    expect(child.command).toBe('claude');
    expect(child.args).toEqual(expect.arrayContaining(['--session-id', SESSION]));
    expect(sentTexts(child)).toEqual(['Write plan.md.']);
    expect(child.stdinEnded).toBe(true);
    expect(factory.logLines()).toHaveLength(4);

    expect(JSON.parse(requiredValue(factory.logLines()[3], 'log line 3'))).toMatchObject({
      type: 'result',
      result: 'done',
    });
  });

  it('forwards a message that arrives mid-turn into the same turn', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(assistantLine('reading files'));
          factory.channel.queueMessage('also check the README');
        },
        () => {
          child.emit(resultLine('folded both'));
        },
      ]);

      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome.turnTexts).toEqual(['folded both']);
    expect(sentTexts(launcher.spawnedAt(0))).toEqual(['Write plan.md.', 'also check the README']);
  });

  it('sends messages that arrived before a result and waits for another result', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          factory.channel.queueMessage('follow up');
          child.emit(resultLine('one'));
        },
        () => {
          child.emit(resultLine('two'));
        },
      ]);

      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create({ pollMs: 60_000 }));

    expect(outcome.turnTexts).toEqual(['one', 'two']);
    expect(sentTexts(launcher.spawnedAt(0))).toEqual(['Write plan.md.', 'follow up']);
    expect(launcher.spawnedAt(0).stdinEnded).toBe(true);
  });

  it('sums tokens across result events and keeps the last session cost', async () => {
    const lines = readFixture('claude-two-results.ndjson');
    const firstResult = lines.findIndex(line => line.includes('"type":"result"'));

    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          factory.channel.queueMessage('one more requirement');

          lines.slice(0, firstResult + 1).forEach(line => {
            child.emit(line);
          });
        },
        () => {
          lines.slice(firstResult + 1).forEach(line => {
            child.emit(line);
          });
        },
      ]);

      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create({ pollMs: 60_000 }));

    expect(outcome.turnTexts).toHaveLength(2);

    expect(outcome.tokens).toEqual({
      inputTokens: 38,
      outputTokens: 13860,
      cacheReadTokens: 1218556,
      cacheCreationTokens: 69363,
    });

    expect(outcome.sessionCostUsd).toBe(1.0759672);
  });

  it('reports no usage when results carry none', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(resultLine('done'));
        },
      ]);

      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome.tokens).toBeUndefined();
    expect(outcome.sessionCostUsd).toBeUndefined();
  });

  it('ends the input when the budget is reached and leaves waiting messages in the channel', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(initLine());
          factory.channel.queueMessage('one more thing');
          child.emit(BUDGET_RESULT_LINE);
        },
      ]);

      child.onStdinEnd(() => {
        child.exit(1);
      });
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create({ pollMs: 60_000, maxCostUsd: 2.5 }));

    expect(outcome).toMatchObject({
      budgetReached: true,
      exitCode: 1,
      stopped: false,
      sessionCostUsd: 2.6,
      tokens: { inputTokens: 7 },
    });

    expect(factory.channel.messages).toEqual(['one more thing']);
    expect(sentTexts(launcher.spawnedAt(0))).toEqual(['Write plan.md.']);
  });

  it('kills the process group on stop', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(assistantLine('long task'));
          factory.channel.queueControl('stop');
        },
      ]);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome).toEqual({ sessionId: SESSION, exitCode: 143, turnTexts: [], stopped: true });
    expect(launcher.spawnedAt(0).killed).toBe(true);
  });

  it('returns from a stop only after the whole process group is gone', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      child.groupLingerMs = 50;

      onNthMessage(child, [
        () => {
          factory.channel.queueControl('stop');
        },
      ]);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome.stopped).toBe(true);
    expect(launcher.spawnedAt(0).groupGone).toBe(true);
  });

  it('on pause closes stdin after the current result and leaves later messages in the inbox', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          factory.channel.queueControl('pause');

          setTimeout(() => {
            factory.channel.queueMessage('later');
            child.emit(resultLine('paused turn'));
          }, 30);
        },
      ]);

      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome).toMatchObject({ turnTexts: ['paused turn'], stopped: false, exitCode: 0 });
    expect(sentTexts(launcher.spawnedAt(0))).toEqual(['Write plan.md.']);
    expect(factory.channel.messages).toEqual(['later']);
  });

  it('resumes a session and reports a session id that changes', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(resultLine('resumed', 'new-session'));
        },
      ]);

      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env, claudePath: '/bin/claude' }).run(
      factory.create({ resumeSessionId: 'old-session' })
    );

    const child = launcher.spawnedAt(0);
    expect(child.command).toBe('/bin/claude');
    expect(child.args).toEqual(expect.arrayContaining(['--resume', 'old-session']));
    expect(child.args).not.toContain('--session-id');
    expect(factory.sessionIds).toEqual(['old-session', 'new-session']);
    expect(outcome.sessionId).toBe('new-session');
  });

  it('returns the exit code when the process exits without a result', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.exit(1);
        },
      ]);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome).toEqual({ sessionId: SESSION, exitCode: 1, turnTexts: [], stopped: false });
  });

  it('finishes a real process that writes more to stderr than a pipe holds', async () => {
    const claudePath = factory.writeScript(
      'claude',
      [FLOOD_STDERR, 'read line', `echo '${resultLine('done')}'`, 'cat >/dev/null'].join('\n')
    );

    const outcome = await new ClaudeRunner({
      launcher: new NodeProcessLauncher({ environment: processEnvironment() }),
      env,
      claudePath,
    }).run(factory.create());

    expect(outcome).toEqual({ sessionId: SESSION, exitCode: 0, turnTexts: ['done'], stopped: false });
  });

  it('counts a duplicate result event once', async () => {
    const lastResult = requiredValue(
      readFixture('claude-two-results.ndjson').findLast(line => line.includes('"type":"result"')),
      'result line in claude-two-results.ndjson'
    );

    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          [lastResult, lastResult].forEach(line => {
            child.emit(line);
          });
        },
      ]);

      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome.turnTexts).toHaveLength(1);

    expect(outcome.tokens).toEqual({
      inputTokens: 22,
      outputTokens: 7602,
      cacheReadTokens: 805091,
      cacheCreationTokens: 18474,
    });

    expect(outcome.sessionCostUsd).toBe(1.0759672);
  });

  it('counts a byte-identical result without a uuid once', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          [resultLine('done'), resultLine('done')].forEach(line => {
            child.emit(line);
          });
        },
      ]);

      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome.turnTexts).toEqual(['done']);
  });

  it('builds the interactive resume argv and formats log lines', () => {
    const runner = new ClaudeRunner({ launcher: new ScriptedProcessLauncher(() => undefined), env });

    expect(runner.interactiveArgv('abc', 'fac T-001 plan (planner)')).toEqual([
      'claude',
      '--resume',
      'abc',
      '--name',
      'fac T-001 plan (planner)',
    ]);

    expect(runner.formatLogLine(resultLine('all good'))).toBe('result: all good');
    expect(runner.formatLogLine(initLine())).toBeUndefined();
  });
});

describe('ClaudeRunner resume', () => {
  /** Writes the lines in reply to the first message, then exits. */
  function failingLauncher(lines: readonly string[], exitCode = 1): ScriptedProcessLauncher {
    return new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          lines.forEach(line => {
            child.emit(line);
          });

          child.exit(exitCode);
        },
      ]);
    });
  }

  it('reports a missing session and takes no message', async () => {
    const factory = RunRequestFactory.forTest();
    const launcher = failingLauncher([MISSING_SESSION_LINE]);
    factory.channel.queueMessage('also do X');

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create({ resumeSessionId: 'old-session' }));

    expect(outcome).toMatchObject({ resumeFailure: 'session-missing', exitCode: 1, turnTexts: [], stopped: false });
    expect(launcher.spawnedAt(0).stdinEnded).toBe(true);
    expect(factory.channel.messages).toEqual(['also do X']);
  });

  it.each([
    { name: 'an error result without a reason', lines: [failedStartLine()], exitCode: 1 },
    { name: 'another startup failure', lines: [failedStartLine('other_reason')], exitCode: 1 },
    { name: 'an exit without a result', lines: [], exitCode: 1 },
    { name: 'a successful exit without a result', lines: [], exitCode: 0 },
  ])('reports a resume that did not start for $name', async ({ lines, exitCode }) => {
    const factory = RunRequestFactory.forTest();
    const launcher = failingLauncher(lines, exitCode);
    factory.channel.queueMessage('also do X');

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create({ resumeSessionId: 'old-session' }));

    expect(outcome).toMatchObject({ resumeFailure: 'not-started', exitCode: 1, turnTexts: [], stopped: false });
    expect(factory.channel.messages).toEqual(['also do X']);
  });

  it.each([
    { name: 'a new session', lines: [MISSING_SESSION_LINE], resumeSessionId: undefined },
    {
      name: 'a resumed session that fails after its init line',
      lines: [initLine('old-session'), failedStartLine()],
      resumeSessionId: 'old-session',
    },
  ])('reports no failed resume for $name', async ({ lines, resumeSessionId }) => {
    const factory = RunRequestFactory.forTest();
    const launcher = failingLauncher(lines);

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create({ resumeSessionId }));

    expect(outcome.exitCode).toBe(1);
    expect(outcome).not.toHaveProperty('resumeFailure');
  });

  it('reports a resume that did not start when it is stopped before its init line', async () => {
    const factory = RunRequestFactory.forTest();

    const launcher = new ScriptedProcessLauncher(() => {
      factory.channel.queueControl('stop');
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create({ resumeSessionId: 'old-session' }));

    expect(outcome).toMatchObject({ resumeFailure: 'not-started', exitCode: 143, turnTexts: [], stopped: true });
  });

  it.each([
    { name: 'a missing session', line: MISSING_SESSION_LINE, resumeFailure: 'session-missing' },
    { name: 'another startup failure', line: failedStartLine('other_reason'), resumeFailure: 'not-started' },
    { name: 'an error without a reason', line: failedStartLine(), resumeFailure: 'not-started' },
  ])(
    'keeps the failing exit code when a process that reported $name has to be ended',
    async ({ line, resumeFailure }) => {
      const factory = RunRequestFactory.forTest();
      const scheduler = new ManualTimerScheduler();

      const launcher = new ScriptedProcessLauncher(child => {
        onNthMessage(child, [
          () => {
            child.emit(line);
          },
        ]);
      });

      const running = new ClaudeRunner({ launcher, env, scheduler }).run(
        factory.create({ resumeSessionId: 'old-session' })
      );

      await vi.waitFor(() => {
        expect(scheduler.scheduledCount).toBe(1);
      });

      scheduler.advance(60_000);

      expect(await running).toMatchObject({ resumeFailure, exitCode: 143, note: exitGraceNote(60_000, true) });
      expect(launcher.spawnedAt(0).stdinEnded).toBe(true);
    }
  );

  it('sends a waiting message only after claude reports the resumed session', async () => {
    const factory = RunRequestFactory.forTest();

    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(HOOK_LINE);
        },
        () => {
          child.emit(resultLine('did both', 'old-session'));
        },
      ]);

      exitOnStdinEnd(child);
    });

    factory.channel.queueMessage('also do X');
    const running = new ClaudeRunner({ launcher, env }).run(factory.create({ resumeSessionId: 'old-session' }));

    await vi.waitFor(() => {
      expect(factory.logLines()).toContain(HOOK_LINE);
    });

    const pollsAtHook = factory.channel.polls;

    await vi.waitFor(() => {
      expect(factory.channel.polls).toBeGreaterThan(pollsAtHook + 1);
    });

    const child = launcher.spawnedAt(0);
    const sentBeforeInit = sentTexts(child);
    child.emit(initLine('old-session'));
    const outcome = await running;

    expect(sentBeforeInit).toEqual(['Write plan.md.']);
    expect(sentTexts(child)).toEqual(['Write plan.md.', 'also do X']);
    expect(outcome.turnTexts).toEqual(['did both']);
  });
});

describe('ClaudeRunner exit grace', () => {
  let factory: RunRequestFactory;
  let scheduler: ManualTimerScheduler;

  beforeEach(() => {
    factory = new RunRequestFactory();
    scheduler = new ManualTimerScheduler();
  });

  afterEach(() => {
    factory.cleanup();
  });

  async function graceArmed(count: number): Promise<void> {
    await vi.waitFor(() => {
      expect(scheduler.scheduledCount).toBe(count);
    });
  }

  async function logged(count: number): Promise<void> {
    await vi.waitFor(() => {
      expect(factory.logLines()).toHaveLength(count);
    });
  }

  function checks(...ids: string[]): string {
    return JSON.stringify({
      type: 'system',
      subtype: 'background_tasks_changed',
      tasks: ids.map(id => ({ task_id: id, task_type: 'local_bash' })),
    });
  }

  it('keeps the exit timer on a budget error even with a background check', async () => {
    const launcher = new ScriptedProcessLauncher(() => undefined);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);
    child.emit(checks('a'));
    child.emit(BUDGET_RESULT_LINE);

    await graceArmed(1);
    scheduler.advance(60_000);

    expect(await running).toMatchObject({ budgetReached: true, exitCode: 1 });
  });

  it('does not wait for an unrelated server after a final answer', async () => {
    const launcher = new ScriptedProcessLauncher(() => undefined);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);
    child.emit(checks('server'));
    child.emit(resultLine('Done'));

    await graceArmed(1);
    scheduler.advance(60_000);

    expect(await running).toMatchObject({ exitCode: 0 });
  });

  it('fails if Claude exits with only an interim wait message', async () => {
    const launcher = new ScriptedProcessLauncher(() => undefined);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);
    child.emit(checks('a'));
    child.emit(resultLine('WAITING_FOR_COMMANDS'));
    child.exit(0);

    const outcome = await running;
    expect(outcome.exitCode).toBe(1);
    expect(outcome.note).toContain('without a final answer');
    expect(factory.logLines().at(-1)).toContain(outcome.note);
  });

  it('explains why a wait without any background commands failed', async () => {
    const launcher = new ScriptedProcessLauncher(() => undefined);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);
    child.emit(resultLine('WAITING_FOR_COMMANDS'));
    await graceArmed(1);

    scheduler.advance(60_000);

    const outcome = await running;
    expect(outcome.exitCode).toBe(1);
    expect(outcome.note).toContain('WAITING_FOR_COMMANDS without a final answer');
    expect(factory.logLines().at(-1)).toContain(outcome.note);
  });

  it('accepts steering during a command wait and closes input after the final reply', async () => {
    const launcher = new ScriptedProcessLauncher(exitOnStdinEnd);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);
    child.emit(checks('a'));
    child.emit(resultLine('WAITING_FOR_COMMANDS'));
    await graceArmed(1);

    expect(child.stdinEnded).toBe(false);
    factory.channel.queueMessage('also check lint');

    await vi.waitFor(() => {
      expect(sentTexts(child)).toContain('also check lint');
    });

    child.emit(checks());
    child.emit(resultLine('Checks passed'));

    expect(await running).toMatchObject({ exitCode: 0, stopped: false });
    expect(child.stdinEnded).toBe(true);
  });

  it.each(['before', 'after'])('parks the task when paused %s the command wait begins', async when => {
    const launcher = new ScriptedProcessLauncher(exitOnStdinEnd);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);
    child.emit(checks('a'));
    if (when === 'before') {
      factory.channel.queueControl('pause');
      await vi.waitUntil(() => factory.channel.polls > 0);
    }

    child.emit(resultLine('WAITING_FOR_COMMANDS'));
    if (when === 'after') {
      await graceArmed(1);
      factory.channel.queueControl('pause');
    }

    expect(await running).toMatchObject({ stopped: true });
    expect(scheduler.pendingCount).toBe(0);
  });

  it.each(['task notification', 'steering'])('lets a turn resumed by %s finish on pause', async event => {
    const launcher = new ScriptedProcessLauncher(exitOnStdinEnd);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);
    child.emit(checks('a'));
    child.emit(resultLine('WAITING_FOR_COMMANDS'));
    await graceArmed(1);
    child.emit(checks());
    await graceArmed(2);
    scheduler.advance(59_000);

    if (event === 'steering') {
      factory.channel.queueMessage('also check lint');
      await vi.waitUntil(() => sentTexts(child).includes('also check lint'));
    } else {
      child.emit(JSON.stringify({ type: 'system', subtype: 'task_notification', task_id: 'a', status: 'completed' }));
      await logged(5);
    }
    const polls = factory.channel.polls;
    factory.channel.queueControl('pause');
    await vi.waitUntil(() => factory.channel.polls > polls);
    scheduler.advance(1_000);
    child.emit(resultLine('Checks passed'));

    expect(await running).toMatchObject({ exitCode: 0, stopped: false });
    expect(child.killed).toBe(false);
  });

  it('checks for a pause before sending queued steering at the wait result', async () => {
    const launcher = new ScriptedProcessLauncher(() => undefined);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);
    factory.channel.queueControl('pause');
    factory.channel.queueMessage('later');

    child.emit(checks('a'));
    child.emit(resultLine('WAITING_FOR_COMMANDS'));
    await vi.waitUntil(() => factory.logLines().length >= 3);
    scheduler.advance(30 * 60_000);

    expect(await running).toMatchObject({ stopped: true });
    expect(factory.channel.messages).toEqual(['later']);
  });

  it('honors a pending pause even if stdin failed before the wait result', async () => {
    const launcher = new ScriptedProcessLauncher(() => undefined);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);
    factory.channel.queueControl('pause');
    await vi.waitUntil(() => factory.channel.polls > 0);

    child.stdin.emit('error', new Error('broken pipe'));
    child.emit(checks('a'));
    child.emit(resultLine('WAITING_FOR_COMMANDS'));
    await logged(3);
    scheduler.advance(30 * 60_000);

    expect(await running).toMatchObject({ stopped: true });
    expect(scheduler.pendingCount).toBe(0);
  });

  it('limits a background command even when it sends progress events', async () => {
    const launcher = new ScriptedProcessLauncher(() => undefined);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);
    child.emit(checks('server'));
    child.emit(resultLine('WAITING_FOR_COMMANDS'));
    await logged(3);

    scheduler.advance(29 * 60_000);
    expect(child.killed).toBe(false);
    child.emit(JSON.stringify({ type: 'tool_progress' }));
    await logged(4);
    scheduler.advance(60_000);

    expect(child.killed).toBe(true);
    const outcome = await running;
    expect(outcome.exitCode).toBe(1);
    expect(outcome.note).toContain('30 minutes');
  });

  it('waits through quiet background checks and restores the exit timer when the last one finishes', async () => {
    const launcher = new ScriptedProcessLauncher(() => undefined);
    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    const child = launcher.spawnedAt(0);

    child.emit(checks('a', 'b'));
    child.emit(resultLine('WAITING_FOR_COMMANDS'));
    child.emit(checks('b'));
    await logged(4);
    scheduler.advance(240_000);
    expect(child.killed).toBe(false);

    child.emit(checks());
    await graceArmed(2);
    child.emit(resultLine('Checks passed'));
    await graceArmed(3);
    child.exit(0);

    expect((await running).turnTexts).toEqual(['WAITING_FOR_COMMANDS', 'Checks passed']);
  });

  it('ends a child that only sends keep_alive after its last result', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(resultLine('done'));
        },
      ]);

      child.onStdinEnd(() => {
        [KEEP_ALIVE, KEEP_ALIVE, KEEP_ALIVE].forEach(line => {
          child.emit(line);
        });
      });
    });

    const runner = new ClaudeRunner({ launcher, env, scheduler });

    const running = runner.run(factory.create());
    await graceArmed(1);
    await logged(5);
    scheduler.advance(59_999);
    const killedEarly = launcher.spawnedAt(0).killed;
    scheduler.advance(1);
    const outcome = await running;

    expect(killedEarly).toBe(false);
    expect(launcher.spawnedAt(0).killed).toBe(true);

    expect(outcome).toEqual({
      sessionId: SESSION,
      exitCode: 0,
      turnTexts: ['done'],
      stopped: false,
      note: exitGraceNote(60_000, false),
    });

    expect(scheduler.scheduledCount).toBe(1);
    const lastLine = requiredValue(factory.logLines().at(-1), 'last log line');
    expect(JSON.parse(lastLine)).toMatchObject({ type: 'fac_note' });
    expect(runner.formatLogLine(lastLine)).toBe('claude did not exit after its last result; fac ended it after 60s');
  });

  it('stamps each logged line from RuntimeEnv', async () => {
    let calls = 0;

    const steppingEnv: RuntimeEnv = {
      now: () => {
        calls += 1;

        return new Date(1_000_000 + 7 * calls);
      },
      uuid: () => SESSION,
    };

    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(resultLine('done'));
        },
      ]);

      child.onStdinEnd(() => {
        child.emit(KEEP_ALIVE);
      });
    });

    const running = new ClaudeRunner({ launcher, env: steppingEnv, scheduler }).run(factory.create());
    await graceArmed(1);
    await logged(3);
    scheduler.advance(60_000);
    await running;

    const stamps = factory.stampedLogLines().map(line => (JSON.parse(line) as { fac_ts: unknown }).fac_ts);
    const [firstMessageLine, result, keepAlive, graceNote] = factory.logLines();
    expect(stamps).toEqual([1_000_007, 1_000_014, 1_000_021, 1_000_028]);
    expect(JSON.parse(requiredValue(firstMessageLine, 'first message line'))).toMatchObject({ type: 'user' });
    expect(result).toBe(resultLine('done'));
    expect(keepAlive).toBe(KEEP_ALIVE);
    expect(JSON.parse(requiredValue(graceNote, 'grace note'))).toMatchObject({ type: 'fac_note' });
  });

  it('does not end a child that keeps working after stdin closes', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(resultLine('done'));
        },
      ]);
    });

    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    await graceArmed(1);
    const child = launcher.spawnedAt(0);
    scheduler.advance(50_000);
    child.emit(assistantLine('background agent finished'));
    await graceArmed(2);
    scheduler.advance(50_000);
    child.emit(KEEP_ALIVE);
    await logged(4);
    scheduler.advance(9_999);
    const killedBeforeExit = child.killed;
    child.exit(3);
    const outcome = await running;

    expect(killedBeforeExit).toBe(false);
    expect(outcome.exitCode).toBe(3);
    expect(outcome).not.toHaveProperty('note');
    expect(child.killed).toBe(false);
  });

  it('leaves a child that exits within the grace period alone', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(resultLine('done'));
        },
      ]);
    });

    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    await graceArmed(1);
    scheduler.advance(30_000);
    launcher.spawnedAt(0).exit(0);
    const outcome = await running;

    expect(launcher.spawnedAt(0).killed).toBe(false);
    expect(scheduler.pendingCount).toBe(0);
    expect(outcome).toEqual({ sessionId: SESSION, exitCode: 0, turnTexts: ['done'], stopped: false });
  });

  it('reports a rejected usage window with its reset time', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(
            JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1797535200 } })
          );

          child.emit(errorResultLine('usage limit reached'));
          child.exit(1);
        },
      ]);
    });

    const outcome = await new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());

    expect(outcome.retryAtMs).toBe(1797535200000);
  });

  it('fails a run that it ends after an error result', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(errorResultLine('usage limit reached'));
        },
      ]);
    });

    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create());
    await graceArmed(1);
    scheduler.advance(60_000);
    const outcome = await running;

    expect(launcher.spawnedAt(0).killed).toBe(true);

    expect(outcome).toEqual({
      sessionId: SESSION,
      exitCode: 1,
      turnTexts: ['usage limit reached'],
      stopped: false,
      note: 'claude did not exit after its last result, which was an error; fac ended it after 60s',
    });

    const lastLine = requiredValue(factory.logLines().at(-1), 'last log line');
    expect(JSON.parse(lastLine)).toEqual({ type: 'fac_note', text: outcome.note });
  });

  it('passes a run that it ends when a later result follows an error result', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          factory.channel.queueMessage('try again');
          child.emit(errorResultLine('overloaded'));
        },
        () => {
          child.emit(resultLine('done'));
        },
      ]);
    });

    const running = new ClaudeRunner({ launcher, env, scheduler }).run(factory.create({ pollMs: 60_000 }));
    await graceArmed(1);
    scheduler.advance(60_000);
    const outcome = await running;

    expect(outcome).toMatchObject({
      exitCode: 0,
      turnTexts: ['overloaded', 'done'],
      note: 'claude did not exit after its last result; fac ended it after 60s',
    });
  });

  it('honours a custom exit grace', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(resultLine('done'));
        },
      ]);
    });

    const running = new ClaudeRunner({ launcher, env, scheduler, exitGraceMs: 5_000 }).run(factory.create());
    await graceArmed(1);
    scheduler.advance(5_000);
    const outcome = await running;

    expect(launcher.spawnedAt(0).killed).toBe(true);
    expect(outcome.note).toBe('claude did not exit after its last result; fac ended it after 5s');
  });

  it('passes 5-minute prompt caching and disables auto-memory when extensions are off, while letting processEnv override', async () => {
    const launcher = new ScriptedProcessLauncher(child => {
      onNthMessage(child, [
        () => {
          child.emit(initLine());
          child.emit(resultLine('done'));
        },
      ]);

      exitOnStdinEnd(child);
    });

    await new ClaudeRunner({ launcher, env }).run(factory.create({ claudeExtensions: false }));

    expect(launcher.spawnedAt(0).env).toEqual({
      FORCE_PROMPT_CACHING_5M: '1',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    });

    await new ClaudeRunner({ launcher, env, processEnv: { FORCE_PROMPT_CACHING_5M: '0', EXTRA: 'yes' } }).run(
      factory.create({ claudeExtensions: true })
    );

    expect(launcher.spawnedAt(1).env).toEqual({
      FORCE_PROMPT_CACHING_5M: '0',
      EXTRA: 'yes',
    });
  });
});
