import { RECORD_CALL, RecordingProgramStub } from './recording-program-stub.js';

/** The directories that hold sh and its tools, and no claude. */
export const SYSTEM_PATH = '/usr/bin:/bin';

/** A `claude` that prints `output` as its final message and exits with `exitCode`. */
export class PublishClaudeStub extends RecordingProgramStub {
  private constructor(output: string, exitCode: number) {
    super('claude');

    this.writeScript(['#!/bin/sh', RECORD_CALL, "cat <<'OUTPUT'", output, 'OUTPUT', `exit ${exitCode}`, ''].join('\n'));
  }

  static create({ output, exitCode = 0 }: { output: string; exitCode?: number }): PublishClaudeStub {
    return new PublishClaudeStub(output, exitCode);
  }

  /** PATH with the stub as the only claude. */
  override path(): string {
    return `${this.binDir}:${SYSTEM_PATH}`;
  }
}
