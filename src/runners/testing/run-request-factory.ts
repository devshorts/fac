import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';

import type { RunRequest } from '../runner.js';

import { ScriptedChannel } from './scripted-channel.js';

const STAMP_PREFIX = /^\{"fac_ts":\d+(,|(?=\}))/;

function unstampLogLine(line: string): string {
  return line.replace(STAMP_PREFIX, '{');
}

/** Builds RunRequests that log into a fresh temp dir and record every onSessionId call. */
export class RunRequestFactory {
  readonly channel = new ScriptedChannel();
  readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-runner-'));
  readonly logPath = path.join(this.dir, 'runs', 'run-1.jsonl');
  readonly sessionIds: string[] = [];

  /** A factory whose temp dir is removed when the test ends. */
  static forTest(): RunRequestFactory {
    const factory = new RunRequestFactory();

    onTestFinished(() => {
      factory.cleanup();
    });

    return factory;
  }

  cleanup(): void {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  create(overrides: Partial<RunRequest> = {}): RunRequest {
    return {
      cwd: this.dir,
      systemPrompt: 'You are the planner.',
      firstMessage: 'Write plan.md.',
      permissions: 'task-files',
      claudeFullMode: 'auto',
      claudeExtensions: true,
      allowedTools: [],
      addDirs: [],
      checkCommand: undefined,
      sessionName: 'fac T-001 plan (planner)',
      logPath: this.logPath,
      channel: this.channel,
      onSessionId: id => this.sessionIds.push(id),
      pollMs: 5,
      ...overrides,
    };
  }

  /** The log lines without the fac_ts stamp RunLog puts in front of each JSON object line. */
  logLines(): string[] {
    return this.stampedLogLines().map(unstampLogLine);
  }

  /** The log lines as written, stamps included. */
  stampedLogLines(): string[] {
    return fs
      .readFileSync(this.logPath, 'utf8')
      .split('\n')
      .filter(line => line.length > 0);
  }

  /** Writes an executable sh script into the temp dir, for runs against a real process standing in for the CLI. */
  writeScript(name: string, body: string): string {
    const file = path.join(this.dir, name);
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });

    return file;
  }
}

export function readFixture(name: string): string[] {
  const file = path.join(import.meta.dirname, '..', 'fixtures', name);

  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(line => line.length > 0);
}
