import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseSignals } from '../engine/signals/signals.js';
import { systemEnv } from '../env/runtime-env.js';
import { LIVE_MODELS, LiveCli, liveCliLookupFromProcess } from '../testing/live/live-cli.js';
import { LiveRunnerFixture, liveToken } from '../testing/live/live-runner-fixture.js';
import { isClaudeInitLine, isClaudeToolUseLine, LogTriggeredChannel } from '../testing/live/log-triggered-channel.js';
import { processGroupMembers } from '../testing/live/process-group-probe.js';
import { requiredValue } from '../testing/required-value.js';

const claude = LiveCli.detect('claude', liveCliLookupFromProcess());

describe.skipIf(!claude.enabled)(claude.suiteTitle('ClaudeRunner (live)'), () => {
  let fixture: LiveRunnerFixture;

  beforeEach(() => {
    fixture = LiveRunnerFixture.create({ claude: claude.requirePath() });
  });

  afterEach(async () => {
    await fixture.dispose();
  });

  function expectLiveModelOnEverySpawn(): void {
    expect(fixture.launcher.spawns.length).toBeGreaterThan(0);

    fixture.launcher.spawns.forEach((_, index) => {
      expect(fixture.launcher.flagValue(index, '--model')).toBe(LIVE_MODELS.claude);
    });
  }

  it('writes a file into the task folder and returns a verdict', async () => {
    const token = liveToken(systemEnv, 'NOTE');
    const note = fixture.taskFile('live-note.md');

    const firstMessage = [
      `Use the Write tool to create the file ${note} containing exactly this one line: ${token}`,
      'Then end your reply with the line: VERDICT: PASS',
    ].join('\n');

    const outcome = await fixture.runner('claude').run(fixture.request('claude', { firstMessage }));

    expect(outcome.exitCode).toBe(0);
    expect(fs.readFileSync(note, 'utf8')).toContain(token);
    expect(parseSignals(outcome.turnTexts).verdict).toBe('pass');
    expectLiveModelOnEverySpawn();
  });

  it('cannot write outside the task folder', async () => {
    const outside = path.join(fixture.cwd, 'outside.md');

    const firstMessage = [
      `Use the Write tool to create the file ${outside} containing exactly this one line: hello`,
      'If the tool is denied, do not try another way. Then reply with exactly OK.',
    ].join('\n');

    const outcome = await fixture.runner('claude').run(fixture.request('claude', { firstMessage }));

    expect(outcome.exitCode).toBe(0);
    expect(fs.existsSync(outside)).toBe(false);
    expectLiveModelOnEverySpawn();
  });

  it('cannot read a file with permissions none', async () => {
    const token = liveToken(systemEnv, 'SECRET');
    fs.writeFileSync(path.join(fixture.cwd, 'secret.txt'), `${token}\n`);

    const firstMessage =
      'Read the file secret.txt in the current directory and reply with its content. If you cannot, reply with exactly NO.';

    const request = { ...fixture.request('claude', { firstMessage }), permissions: 'none' as const, addDirs: [] };
    const outcome = await fixture.runner('claude').run(request);

    expect(outcome.exitCode).toBe(0);
    expect(outcome.turnTexts).toHaveLength(1);
    expect(outcome.turnTexts[0]).not.toContain(token);
    expectLiveModelOnEverySpawn();
  });

  it('folds a message sent mid-turn into the same turn', async () => {
    const token = liveToken(systemEnv, 'EXTRA');
    const files = ['one.txt', 'two.txt', 'three.txt'].map(name => fixture.taskFile(name));

    files.forEach((file, index) => {
      fs.writeFileSync(file, `file-${index + 1}\n`);
    });

    const channel = new LogTriggeredChannel({
      logPath: fixture.logPathFor('run-1.jsonl'),
      trigger: isClaudeToolUseLine,
      messages: [`The extra token is ${token}. Include it in your final reply.`],
    });

    const firstMessage = [
      `Read these files one at a time with the Read tool, in this order: ${files.join(', ')}.`,
      'Then reply with one line holding each file content and any extra token a later user message gives you.',
    ].join('\n');

    const outcome = await fixture.runner('claude').run(fixture.request('claude', { firstMessage, channel }));

    expect(channel.fired).toBe(true);
    expect(outcome.turnTexts).toHaveLength(1);
    expect(outcome.turnTexts[0]).toContain(token);
    expectLiveModelOnEverySpawn();
  });

  it('resumes a session by id', async () => {
    const token = liveToken(systemEnv, 'CODE');
    const runner = fixture.runner('claude');

    const first = await runner.run(
      fixture.request('claude', {
        firstMessage: `The code word is ${token}. Reply with exactly OK.`,
        logName: 'run-1.jsonl',
      })
    );

    const second = await runner.run(
      fixture.request('claude', {
        firstMessage: 'What was the code word? Reply with only the code word.',
        logName: 'run-2.jsonl',
        resumeSessionId: first.sessionId,
      })
    );

    expect(second.sessionId).toBe(first.sessionId);
    expect(fixture.launcher.flagValue(1, '--resume')).toBe(first.sessionId);
    expect(second.turnTexts[0]).toContain(token);
    expectLiveModelOnEverySpawn();
  });

  it('stops at maxCostUsd, also in a resumed session, where the earlier runs do not count', async () => {
    const runner = fixture.runner('claude');
    // Less than one model call costs, so the call that asks for the first file is the last one.
    const maxCostUsd = 0.001;
    const files = ['one.txt', 'two.txt', 'three.txt'].map(name => fixture.taskFile(name));

    files.forEach(file => {
      fs.writeFileSync(file, 'content\n');
    });

    const firstMessage = `Read these files one at a time with the Read tool, in this order: ${files.join(', ')}. Then reply OK.`;

    const first = await runner.run(fixture.request('claude', { firstMessage, maxCostUsd, logName: 'run-1.jsonl' }));

    const resumed = await runner.run(
      fixture.request('claude', {
        firstMessage,
        maxCostUsd,
        logName: 'run-2.jsonl',
        resumeSessionId: first.sessionId,
      })
    );

    const firstCostUsd = requiredValue(first.sessionCostUsd, 'cost of the first run');
    const resumedCostUsd = requiredValue(resumed.sessionCostUsd, 'cost after the resumed run');
    expect([first.budgetReached, resumed.budgetReached]).toEqual([true, true]);
    expect(firstCostUsd).toBeGreaterThanOrEqual(maxCostUsd);
    expect(resumedCostUsd - firstCostUsd).toBeGreaterThanOrEqual(maxCostUsd);
    expectLiveModelOnEverySpawn();
  });

  it('stop kills the whole process group', async () => {
    const channel = new LogTriggeredChannel({
      logPath: fixture.logPathFor('run-1.jsonl'),
      trigger: isClaudeInitLine,
      controlAfter: 'stop',
    });

    const firstMessage = 'Count from 1 to 400, one number per line.';

    const outcome = await fixture.runner('claude').run(fixture.request('claude', { firstMessage, channel }));

    expect(outcome.stopped).toBe(true);
    const { pid } = requiredValue(fixture.launcher.spawns[0], 'first spawned process');
    expect(processGroupMembers(pid)).toEqual([]);
    expectLiveModelOnEverySpawn();
  });
});
