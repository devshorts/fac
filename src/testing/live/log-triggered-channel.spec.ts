import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { readFixture } from '../../runners/testing/run-request-factory.js';
import { isClaudeInitLine, isClaudeToolUseLine, LogTriggeredChannel } from './log-triggered-channel.js';

describe('LogTriggeredChannel', () => {
  const dirs: string[] = [];

  afterEach(() => {
    dirs.splice(0).forEach(dir => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
  });

  function logPath(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-channel-'));
    dirs.push(dir);

    return path.join(dir, 'run.jsonl');
  }

  const trigger = (raw: string): boolean => raw.includes('GO');

  it('counts a missing log file as no lines', () => {
    const channel = new LogTriggeredChannel({ logPath: logPath(), trigger, messages: ['hi'], controlAfter: 'stop' });

    expect(channel.takeMessages()).toEqual([]);
    expect(channel.control()).toBe('continue');
    expect(channel.fired).toBe(false);
  });

  it('stays silent until a matching line arrives, then sends its messages once', () => {
    const log = logPath();
    fs.writeFileSync(log, 'waiting\n');
    const channel = new LogTriggeredChannel({ logPath: log, trigger, messages: ['one', 'two'] });

    expect(channel.takeMessages()).toEqual([]);

    fs.appendFileSync(log, 'GO\n');

    expect(channel.takeMessages()).toEqual(['one', 'two']);
    expect(channel.takeMessages()).toEqual([]);
    expect(channel.fired).toBe(true);
    expect(channel.control()).toBe('continue');
  });

  it('returns controlAfter once the trigger fired', () => {
    const log = logPath();
    const channel = new LogTriggeredChannel({ logPath: log, trigger, controlAfter: 'stop' });

    expect(channel.control()).toBe('continue');

    fs.writeFileSync(log, 'GO\n');

    expect(channel.control()).toBe('stop');
    expect(channel.control()).toBe('stop');
    expect(channel.takeMessages()).toEqual([]);
  });
});

describe('claude line predicates', () => {
  const lines = readFixture('claude-turn.ndjson');

  it('recognizes only the init line', () => {
    expect(lines.map(isClaudeInitLine)).toEqual(lines.map((_, index) => index === 0));
  });

  it('recognizes assistant lines that hold a tool_use', () => {
    expect(lines.map(isClaudeToolUseLine)).toEqual(lines.map((_, index) => [3, 6, 8].includes(index)));
  });

  it('ignores lines that are not JSON objects', () => {
    expect(isClaudeInitLine('not json')).toBe(false);
    expect(isClaudeToolUseLine('[]')).toBe(false);
  });
});
