import path from 'node:path';

import type { FactoryAppApi } from '../engine/engine-contracts.js';
import type { ChatLogParser } from '../runners/runner.js';
import type { RunRecord } from '../tasks/task-state.js';
import type { RunChat } from './chat-model.js';

import { RunLogReader } from '../logs/run-log-reader.js';

interface ParsedLog {
  readonly reader: RunLogReader;
  readonly parser: ChatLogParser;
  offset: number;
}

/** Parses agent run logs into chat items, reading only the bytes appended since the previous call. */
export class RunChatCache {
  private readonly logs = new Map<string, ParsedLog>();

  constructor(private readonly app: Pick<FactoryAppApi, 'chatParser' | 'paths'>) {}

  /** Chat items of every run that has a runner, in the order given. */
  read(taskId: string, runs: readonly RunRecord[]): RunChat[] {
    return runs.flatMap(run => {
      const log = this.logFor(taskId, run);
      if (log === undefined) {
        return [];
      }
      const chunk = log.reader.readFrom(log.offset);

      chunk.lines.forEach(line => {
        log.parser.add(line);
      });

      log.offset = chunk.nextOffset;

      return [{ run, items: log.parser.items() }];
    });
  }

  private logFor(taskId: string, run: RunRecord): ParsedLog | undefined {
    if (run.logPath === undefined) {
      return undefined;
    }
    const file = path.join(this.app.paths.taskDir(taskId), run.logPath);
    const cached = this.logs.get(file);
    if (cached !== undefined) {
      return cached;
    }
    const parser = this.app.chatParser(run);
    if (parser === undefined) {
      return undefined;
    }
    const created: ParsedLog = { reader: new RunLogReader(file), parser, offset: 0 };
    this.logs.set(file, created);

    return created;
  }
}
