import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FactoryPaths } from '../../paths/factory-paths.js';
import { formatCommandLogLine } from '../../runners/log-format.js';
import type { RunRecord } from '../../tasks/task-state.js';
import { agentRun } from '../../testing/fake-factory-app.js';
import { RunLogLinkScanner } from './run-log-link-scanner.js';

const PR_URL = 'https://github.com/acme/app/pull/6';
const COMMAND_RUN: RunRecord = {
  runId: 'p1',
  stage: 'pr',
  kind: 'command',
  startedAt: '2026-01-01T10:00:00.000Z',
  logPath: 'runs/p1.jsonl',
};
const PERSONA_RUN = agentRun('r1', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T09:00:00.000Z' });

function commandLine(stream: 'stdout' | 'stderr', text: string): string {
  return JSON.stringify({ stream, text });
}

describe('RunLogLinkScanner', () => {
  let root: string;
  let paths: FactoryPaths;
  let scanner: RunLogLinkScanner;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-links-'));
    paths = new FactoryPaths(root);
    scanner = new RunLogLinkScanner({
      paths,
      formatLogLine: (run, raw) => (run.runner === undefined ? formatCommandLogLine(raw) : raw),
    });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function appendLog(run: RunRecord, lines: readonly string[]): void {
    const file = path.join(paths.taskDir('T-001'), run.logPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, lines.map((line) => `${line}\n`).join(''));
  }

  it('keeps the formatted command-run lines that mention a pull request and skips persona logs', () => {
    appendLog(COMMAND_RUN, [
      commandLine('stdout', 'pushing branch'),
      commandLine('stderr', 'Creating pull request for factory/T-001 into main'),
      commandLine('stdout', PR_URL),
    ]);
    appendLog(PERSONA_RUN, [JSON.stringify({ text: 'see https://github.com/other/repo/pull/99' })]);

    expect(scanner.read('T-001', [PERSONA_RUN, COMMAND_RUN])).toEqual([
      'stderr: Creating pull request for factory/T-001 into main',
      PR_URL,
    ]);
  });

  it('reads appended lines from the stored offset and keeps the earlier ones', () => {
    appendLog(COMMAND_RUN, [commandLine('stdout', PR_URL)]);
    expect(scanner.read('T-001', [COMMAND_RUN])).toEqual([PR_URL]);

    appendLog(COMMAND_RUN, [commandLine('stdout', 'Merged pull request #6')]);

    expect(scanner.read('T-001', [COMMAND_RUN])).toEqual([PR_URL, 'Merged pull request #6']);
  });

  it('returns nothing for a run whose log does not exist yet', () => {
    expect(scanner.read('T-001', [COMMAND_RUN])).toEqual([]);
  });
});
