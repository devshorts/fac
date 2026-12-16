import path from 'node:path';

import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { RunRecord } from '../tasks/task-state.js';

import { RunLogReader } from '../logs/run-log-reader.js';
import { PULL_URL } from './url-scan.js';

const PULL_REQUEST_WORDS = /pull request/i;
/** PULL_URL without the global flag, so test() keeps no lastIndex between lines. */
const PULL_URL_ANYWHERE = new RegExp(PULL_URL.source);

interface ScannedLog {
  readonly reader: RunLogReader;
  readonly matches: string[];
  offset: number;
}

function mentionsPullRequest(line: string): boolean {
  return PULL_URL_ANYWHERE.test(line) || PULL_REQUEST_WORDS.test(line);
}

/**
 * Reads command-run logs incrementally and keeps the formatted lines that mention a pull request. Persona
 * logs are skipped: they carry tool results such as file contents, which can mention unrelated PRs.
 */
export class RunLogLinkScanner {
  private readonly logs = new Map<string, ScannedLog>();

  constructor(private readonly app: Pick<FactoryAppApi, 'formatLogLine' | 'paths'>) {}

  /** Matching formatted lines of every run with kind 'command' and a log, in run order. */
  read(taskId: string, runs: readonly RunRecord[]): string[] {
    return runs.flatMap(run =>
      run.kind === 'command' && run.logPath !== undefined ? this.scan(taskId, run, run.logPath) : []
    );
  }

  private logFor(taskId: string, logPath: string): ScannedLog {
    const file = path.join(this.app.paths.taskDir(taskId), logPath);
    const cached = this.logs.get(file);
    if (cached !== undefined) {
      return cached;
    }
    const created: ScannedLog = { reader: new RunLogReader(file), matches: [], offset: 0 };
    this.logs.set(file, created);

    return created;
  }

  private scan(taskId: string, run: RunRecord, logPath: string): readonly string[] {
    const log = this.logFor(taskId, logPath);
    const chunk = log.reader.readFrom(log.offset);

    chunk.lines.forEach(raw => {
      const line = this.app.formatLogLine(run, raw);
      if (line !== undefined && mentionsPullRequest(line)) {
        log.matches.push(line);
      }
    });

    log.offset = chunk.nextOffset;

    return log.matches;
  }
}
