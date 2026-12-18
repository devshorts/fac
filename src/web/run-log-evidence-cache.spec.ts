import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { RunLogEvidence } from '../views/run-explanations.js';

import { FEEDBACK_OPENING } from '../engine/prompts/prompt-feedback.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { agentRun, commandRun, FakeFactoryApp } from '../testing/fake-factory-app.js';
import { RunLogCaches } from './run-log-caches.js';

const startedAt = '2026-01-01T10:00:00.000Z';

/** The evidence of task T-001 over logs in a temp repo, removed when the test ends. */
class LogScene {
  readonly app: FakeFactoryApp;
  readonly evidence: RunLogEvidence;

  constructor() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-evidence-'));

    onTestFinished(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    this.app = new FakeFactoryApp(new FactoryPaths(root), []);
    this.evidence = new RunLogCaches(this.app).evidence.forTask('T-001');
  }

  write(logPath: string, records: readonly object[]): void {
    const file = path.join(this.app.paths.taskDir('T-001'), logPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, records.map(record => `${JSON.stringify(record)}\n`).join(''));
  }
}

describe('RunLogEvidenceCache', () => {
  it('reads the conflicting files and the last line of a failed command', () => {
    const scene = new LogScene();
    const run = commandRun('c1', { stage: 'pr', startedAt, exitCode: 1 });

    const lines = [
      'rebase conflict: b does not rebase cleanly',
      'a.ts',
      'b.ts',
      'commits on origin/main:',
      'abc Fix',
      '',
    ];

    scene.write(
      run.logPath,
      lines.map(text => ({ stream: 'stderr', text }))
    );

    expect(scene.evidence.commandFailure(run)).toEqual({ conflictFiles: ['a.ts', 'b.ts'], lastLine: 'abc Fix' });
  });

  it('reads the reason of a BLOCKED: line from a command and from an agent', () => {
    const scene = new LogScene();
    const command = commandRun('c1', { stage: 'pr', startedAt, exitCode: 1 });
    const agent = agentRun('a1', { stage: 'build', persona: 'builder', startedAt });
    scene.write(command.logPath, [{ stream: 'stderr', text: 'BLOCKED: push refused' }]);
    scene.write(agent.logPath, [{ text: 'Working.' }, { text: 'Done.\nBLOCKED: no key' }]);

    expect(scene.evidence.commandFailure(command).blocked).toBe('push refused');
    expect(scene.evidence.blockedReason(agent)).toBe('no key');
  });

  it("reads the feedback in an agent's prompt", () => {
    const scene = new LogScene();
    const run = agentRun('a1', { stage: 'build', persona: 'builder', startedAt });
    const content = `## Task\n\n${FEEDBACK_OPENING}Fix the login.\n`;
    scene.write(run.logPath, [{ type: 'user', message: { role: 'user', content } }]);

    expect(scene.evidence.feedback(run)).toBe('Fix the login.');
  });

  it('finds nothing without a log', () => {
    const scene = new LogScene();
    const command = commandRun('c1', { stage: 'pr', startedAt, exitCode: 1 });
    const agent = agentRun('a1', { stage: 'build', persona: 'builder', startedAt });

    expect(scene.evidence.commandFailure(command)).toEqual({});
    expect(scene.evidence.feedback(agent)).toBeUndefined();
    expect(scene.evidence.blockedReason(agent)).toBeUndefined();
  });
});
