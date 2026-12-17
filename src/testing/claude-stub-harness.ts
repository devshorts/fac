import fs from 'node:fs';
import path from 'node:path';
import { onTestFinished, vi } from 'vitest';

import type { TempRepoInput } from './temp-repo.js';

import { processEnvironment } from '../env/process.environment.js';
import { NodeProcessLauncher } from '../process/node-process-launcher.js';
import { ClaudeRunner } from '../runners/claude-runner.js';
import { CountingIdEnv } from './counting-id-env.js';
import { RecordingProgramStub } from './recording-program-stub.js';
import { RepoDriverHarness } from './repo-driver-harness.js';
import { TempRepo } from './temp-repo.js';

const STARTED_DIR = 'started';
const RELEASE_FILE = 'release';
const START_TIMEOUT_MS = 10_000;

/**
 * Creates started/<pid>, which holds the lines sent to stdin, once its init line is out; gives its result once the
 * release file exists, and exits when stdin ends. A background job reads /dev/null unless its stdin is redirected. The
 * sleep stands in for a tool that ignores SIGTERM: it outlives the leader until SIGKILL.
 */
const CLAUDE_SCRIPT = `#!/bin/sh
dir="$(dirname "$0")"
session=''
previous=''
for arg in "$@"; do
  case "$previous" in --session-id|--resume) session="$arg" ;; esac
  previous="$arg"
done
echo "{\\"type\\":\\"system\\",\\"subtype\\":\\"init\\",\\"session_id\\":\\"$session\\"}"
exec 3<&0
cat <&3 > "$dir/${STARTED_DIR}/$$" &
reader=$!
(trap "" TERM; exec sleep 60) < /dev/null > /dev/null 2>&1 3<&- &
while [ ! -e "$dir/${RELEASE_FILE}" ]; do sleep 0.05; done
echo "{\\"type\\":\\"result\\",\\"is_error\\":false,\\"result\\":\\"VERDICT: PASS\\",\\"session_id\\":\\"$session\\"}"
wait "$reader"
`;

class ClaudeStub extends RecordingProgramStub {
  constructor() {
    super('claude');
    fs.mkdirSync(this.startedDir());
    this.writeScript(CLAUDE_SCRIPT);
  }

  /** Lets every process, running or still to come, give its result. */
  release(): void {
    fs.writeFileSync(path.join(this.binDir, RELEASE_FILE), '');
  }

  startedPids(): number[] {
    return fs.readdirSync(this.startedDir()).map(Number);
  }

  stdinOf(pid: number): string {
    return fs.readFileSync(path.join(this.startedDir(), String(pid)), 'utf8');
  }

  private startedDir(): string {
    return path.join(this.binDir, STARTED_DIR);
  }
}

/** RepoDriverHarness with the real ClaudeRunner over a stub `claude`; the running test removes both when it ends. */
export class ClaudeStubHarness extends RepoDriverHarness {
  private constructor(
    repo: TempRepo,
    private readonly claude: ClaudeStub
  ) {
    const env = new CountingIdEnv();
    const launcher = new NodeProcessLauncher({ environment: processEnvironment(), killGraceMs: 200 });
    const runner = new ClaudeRunner({ launcher, env, claudePath: claude.program });
    super({ repo, env, launcher, runners: { claude: runner, agy: runner, ollama: runner } });
  }

  static create(input: TempRepoInput): ClaudeStubHarness {
    const claude = new ClaudeStub();
    const h = new ClaudeStubHarness(TempRepo.create(input), claude);

    onTestFinished(async () => {
      await h.dispose();
      claude.remove();
    });

    return h;
  }

  /** Lets every claude process finish its turn. */
  release(): void {
    this.claude.release();
  }

  /** Every claude process started so far, dead or alive. */
  startedPids(): number[] {
    return this.claude.startedPids();
  }

  /** The stream-json lines a claude process has read. */
  stdinOf(pid: number): string {
    return this.claude.stdinOf(pid);
  }

  /** The pids of the first `count` claude processes, once they have all started. */
  async waitForPids(count: number): Promise<number[]> {
    await vi.waitFor(
      () => {
        if (this.startedPids().length < count) {
          throw new Error(`${this.startedPids().length} of ${count} claude processes started`);
        }
      },
      { timeout: START_TIMEOUT_MS }
    );

    return this.startedPids();
  }
}
