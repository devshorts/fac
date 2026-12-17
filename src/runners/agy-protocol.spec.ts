import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { AgyTurnText, buildAgyArgs, parseAgyLine, resolveAgyPath } from './agy-protocol.js';
import { readFixture } from './testing/run-request-factory.js';

describe('buildAgyArgs', () => {
  it('starts a sandboxed task-files turn', () => {
    const args = buildAgyArgs({
      message: 'hello',
      request: { model: 'gemini-4-neon-high', permissions: 'task-files', addDirs: ['/task'] },
      conversationId: undefined,
    });

    expect(args).toEqual([
      '-p',
      'hello',
      '--output-format',
      'stream-json',
      '--model',
      'gemini-4-neon-high',
      '--disable-slash-commands',
      '--print-timeout',
      '0s',
      '--mode',
      'auto',
      '--sandbox',
      '--add-dir',
      '/task',
    ]);
  });

  it('continues a full-permission conversation', () => {
    const args = buildAgyArgs({
      message: 'again',
      request: { permissions: 'full', addDirs: [] },
      conversationId: 'conv-1',
    });

    expect(args).toEqual([
      '-p',
      'again',
      '--output-format',
      'stream-json',
      '--disable-slash-commands',
      '--print-timeout',
      '0s',
      '--mode',
      'auto',
      '--dangerously-skip-permissions',
      '--conversation',
      'conv-1',
    ]);
  });

  it('refuses a turn without tools, which agy cannot promise', () => {
    const build = () =>
      buildAgyArgs({
        message: 'hello',
        request: { permissions: 'none', addDirs: [] },
        conversationId: undefined,
      });

    expect(build).toThrow(FactoryError);
  });
});

describe('parseAgyLine and AgyTurnText', () => {
  it('takes the conversation id from init and the text of the last agent_response step', () => {
    const lines = readFixture('agy-turn.ndjson').map(parseAgyLine);
    const turn = new AgyTurnText();

    lines.forEach(line => {
      if (line.kind === 'step') {
        turn.add(line.step);
      }
    });

    expect(lines[0]).toEqual({ kind: 'init', conversationId: 'conv-7f3a9c21' });
    expect(turn.text()).toBe('## Findings\n\n1. High: the plan skips migrations.\n\nVERDICT: FAIL');
  });

  it('reads tokens from the result event and ignores step usage', () => {
    const lines = readFixture('agy-result.ndjson').map(parseAgyLine);

    expect(lines.filter(line => line.kind === 'result')).toEqual([
      { kind: 'result', tokens: { inputTokens: 53575, outputTokens: 1867, cacheReadTokens: 114612 } },
    ]);

    expect(lines.filter(line => line.kind === 'step')).toHaveLength(lines.length - 2);
  });

  it('yields empty tokens for a result without usage', () => {
    expect(parseAgyLine(JSON.stringify({ event: 'result', result: {} }))).toEqual({ kind: 'result', tokens: {} });
  });

  it('returns empty text when no agent_response step arrived', () => {
    expect(new AgyTurnText().text()).toBe('');
  });
});

describe('resolveAgyPath', () => {
  const dirs: string[] = [];

  afterEach(() => {
    dirs.splice(0).forEach(dir => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
  });

  function tempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-agy-'));
    dirs.push(dir);

    return dir;
  }

  it('prefers an executable agy on PATH', () => {
    const empty = tempDir();
    const bin = tempDir();
    fs.writeFileSync(path.join(bin, 'agy'), '#!/bin/sh\n', { mode: 0o755 });

    expect(resolveAgyPath({ pathEnv: [empty, bin].join(path.delimiter), home: '/home/me' })).toBe(
      path.join(bin, 'agy')
    );
  });

  it('falls back to ~/.local/bin/agy', () => {
    const bin = tempDir();
    fs.writeFileSync(path.join(bin, 'agy'), 'not executable', { mode: 0o644 });

    expect(resolveAgyPath({ pathEnv: bin, home: '/home/me' })).toBe('/home/me/.local/bin/agy');
  });
});
