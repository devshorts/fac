import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RuntimeEnv } from '../env/runtime-env.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { ClaudeRunner } from './claude-runner.js';
import { readFixture, RunRequestFactory } from './testing/run-request-factory.js';
import { ScriptedProcessLauncher, type ScriptedProcess } from './testing/scripted-process.js';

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

function sentTexts(child: ScriptedProcess): unknown[] {
  return child.stdinLines.map((line) => (JSON.parse(line) as { message: { content: unknown } }).message.content);
}

function exitOnStdinEnd(child: ScriptedProcess): void {
  child.onStdinEnd(() => child.exit(0));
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
    const launcher = new ScriptedProcessLauncher((child) => {
      onNthMessage(child, [() => [initLine(), assistantLine('working'), resultLine('done')].forEach((line) => child.emit(line))]);
      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    const child = launcher.spawned[0]!;
    expect(outcome).toEqual({ sessionId: SESSION, exitCode: 0, turnTexts: ['done'], stopped: false });
    expect(factory.sessionIds).toEqual([SESSION]);
    expect(child.command).toBe('claude');
    expect(child.args).toEqual(expect.arrayContaining(['--session-id', SESSION]));
    expect(sentTexts(child)).toEqual(['Write plan.md.']);
    expect(child.stdinEnded).toBe(true);
    expect(factory.logLines()).toHaveLength(4);
    expect(JSON.parse(factory.logLines()[3]!)).toMatchObject({ type: 'result', result: 'done' });
  });

  it('forwards a message that arrives mid-turn into the same turn', async () => {
    const launcher = new ScriptedProcessLauncher((child) => {
      onNthMessage(child, [
        () => {
          child.emit(assistantLine('reading files'));
          factory.channel.queueMessage('also check the README');
        },
        () => child.emit(resultLine('folded both')),
      ]);
      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome.turnTexts).toEqual(['folded both']);
    expect(sentTexts(launcher.spawned[0]!)).toEqual(['Write plan.md.', 'also check the README']);
  });

  it('sends messages that arrived before a result and waits for another result', async () => {
    const launcher = new ScriptedProcessLauncher((child) => {
      onNthMessage(child, [
        () => {
          factory.channel.queueMessage('follow up');
          child.emit(resultLine('one'));
        },
        () => child.emit(resultLine('two')),
      ]);
      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create({ pollMs: 60_000 }));

    expect(outcome.turnTexts).toEqual(['one', 'two']);
    expect(sentTexts(launcher.spawned[0]!)).toEqual(['Write plan.md.', 'follow up']);
    expect(launcher.spawned[0]!.stdinEnded).toBe(true);
  });

  it('sums tokens across result events and keeps the last session cost', async () => {
    const lines = readFixture('claude-two-results.ndjson');
    const firstResult = lines.findIndex((line) => line.includes('"type":"result"'));
    const launcher = new ScriptedProcessLauncher((child) => {
      onNthMessage(child, [
        () => {
          factory.channel.queueMessage('one more requirement');
          lines.slice(0, firstResult + 1).forEach((line) => child.emit(line));
        },
        () => lines.slice(firstResult + 1).forEach((line) => child.emit(line)),
      ]);
      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create({ pollMs: 60_000 }));

    expect(outcome.turnTexts).toHaveLength(2);
    expect(outcome.tokens).toEqual({ inputTokens: 38, outputTokens: 13860, cacheReadTokens: 1218556, cacheCreationTokens: 69363 });
    expect(outcome.sessionCostUsd).toBe(1.0759672);
  });

  it('reports no usage when results carry none', async () => {
    const launcher = new ScriptedProcessLauncher((child) => {
      onNthMessage(child, [() => child.emit(resultLine('done'))]);
      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome.tokens).toBeUndefined();
    expect(outcome.sessionCostUsd).toBeUndefined();
  });

  it('kills the process group on stop', async () => {
    const launcher = new ScriptedProcessLauncher((child) => {
      onNthMessage(child, [
        () => {
          child.emit(assistantLine('long task'));
          factory.channel.queueControl('stop');
        },
      ]);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome).toEqual({ sessionId: SESSION, exitCode: 143, turnTexts: [], stopped: true });
    expect(launcher.spawned[0]!.killed).toBe(true);
  });

  it('returns from a stop only after the whole process group is gone', async () => {
    const launcher = new ScriptedProcessLauncher((child) => {
      child.groupLingerMs = 50;
      onNthMessage(child, [() => factory.channel.queueControl('stop')]);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome.stopped).toBe(true);
    expect(launcher.spawned[0]!.groupGone).toBe(true);
  });

  it('on pause closes stdin after the current result and leaves later messages in the inbox', async () => {
    const launcher = new ScriptedProcessLauncher((child) => {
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
    expect(sentTexts(launcher.spawned[0]!)).toEqual(['Write plan.md.']);
    expect(factory.channel.messages).toEqual(['later']);
  });

  it('resumes a session and reports a session id that changes', async () => {
    const launcher = new ScriptedProcessLauncher((child) => {
      onNthMessage(child, [() => child.emit(resultLine('resumed', 'new-session'))]);
      exitOnStdinEnd(child);
    });

    const outcome = await new ClaudeRunner({ launcher, env, claudePath: '/bin/claude' }).run(
      factory.create({ resumeSessionId: 'old-session' }),
    );

    const child = launcher.spawned[0]!;
    expect(child.command).toBe('/bin/claude');
    expect(child.args).toEqual(expect.arrayContaining(['--resume', 'old-session']));
    expect(child.args).not.toContain('--session-id');
    expect(factory.sessionIds).toEqual(['old-session', 'new-session']);
    expect(outcome.sessionId).toBe('new-session');
  });

  it('returns the exit code when the process exits without a result', async () => {
    const launcher = new ScriptedProcessLauncher((child) => {
      onNthMessage(child, [() => child.exit(1)]);
    });

    const outcome = await new ClaudeRunner({ launcher, env }).run(factory.create());

    expect(outcome).toEqual({ sessionId: SESSION, exitCode: 1, turnTexts: [], stopped: false });
  });

  it('finishes a real process that writes more to stderr than a pipe holds', async () => {
    const claudePath = factory.writeScript('claude', [FLOOD_STDERR, 'read line', `echo '${resultLine('done')}'`, 'cat >/dev/null'].join('\n'));

    const outcome = await new ClaudeRunner({ launcher: new NodeProcessLauncher(), env, claudePath }).run(factory.create());

    expect(outcome).toEqual({ sessionId: SESSION, exitCode: 0, turnTexts: ['done'], stopped: false });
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
