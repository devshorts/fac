import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RunRequest } from '../runner.js';
import { ScriptedChannel } from './scripted-channel.js';

/** Builds RunRequests that log into a fresh temp dir and record every onSessionId call. */
export class RunRequestFactory {
  readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-runner-'));
  readonly channel = new ScriptedChannel();
  readonly sessionIds: string[] = [];
  readonly logPath = path.join(this.dir, 'runs', 'run-1.jsonl');

  create(overrides: Partial<RunRequest> = {}): RunRequest {
    return {
      cwd: this.dir,
      systemPrompt: 'You are the planner.',
      firstMessage: 'Write plan.md.',
      permissions: 'task-files',
      claudeFullMode: 'auto',
      allowedTools: [],
      addDirs: [],
      logPath: this.logPath,
      channel: this.channel,
      onSessionId: (id) => this.sessionIds.push(id),
      pollMs: 5,
      ...overrides,
    };
  }

  logLines(): string[] {
    return fs.readFileSync(this.logPath, 'utf8').split('\n').filter((line) => line.length > 0);
  }

  cleanup(): void {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}

export function readFixture(name: string): string[] {
  const file = path.join(import.meta.dirname, '..', 'fixtures', name);
  return fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.length > 0);
}
