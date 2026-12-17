import os from 'node:os';

import type { RunnerKind } from '../../config/schema.js';

import { processEnvironment } from '../../env/process.environment.js';
import { findOnPath, isExecutableFile } from '../../process/executable-lookup.js';
import { resolveAgyPath } from '../../runners/agy-protocol.js';
import { isLiveGateOpen, LIVE_GATE_ENV } from './live-gate.js';

/** The runners with a live suite. ollama has none: it needs a server with a pulled model, not only a CLI. */
export type LiveRunnerKind = Exclude<RunnerKind, 'ollama'>;

/** Models the live suite runs. agy accepted the agy id in this task's plan-review run (init.model echoed it, exit 0). */
export const LIVE_MODELS = { claude: 'haiku', agy: 'gemini-4-hydrogen-high' } as const satisfies Record<
  LiveRunnerKind,
  string
>;

export interface LiveCliLookupInput {
  /** Value of PATH. */
  pathEnv: string;
  /** Home directory; agy falls back to <home>/.local/bin/agy. */
  home: string;
  /** Value of FAC_LIVE; the gate opens only for '1'. */
  liveFlag: string | undefined;
}

type LiveCliStatus = { kind: 'gate-closed' } | { kind: 'missing' } | { kind: 'ready'; path: string };

const OPT_IN_REASON = 'live tests call real models; run pnpm test:live';

const MISSING_REASONS: Record<LiveRunnerKind, string> = {
  claude: 'claude not found on PATH',
  agy: 'agy not found on PATH or at ~/.local/bin/agy',
};

function locate(kind: LiveRunnerKind, input: LiveCliLookupInput): string | undefined {
  if (kind === 'claude') {
    return findOnPath('claude', input.pathEnv);
  }
  const agy = resolveAgyPath({ pathEnv: input.pathEnv, home: input.home });

  return isExecutableFile(agy) ? agy : undefined;
}

/** Whether a live suite may run its CLI: the opt-in gate must be open and the binary must resolve. */
export class LiveCli {
  /** True when the gate is open and the binary resolved. */
  get enabled(): boolean {
    return this.status.kind === 'ready';
  }

  /** Absolute path of the binary; undefined when the gate is closed or the binary is missing. */
  get path(): string | undefined {
    return this.status.kind === 'ready' ? this.status.path : undefined;
  }

  private constructor(
    readonly kind: LiveRunnerKind,
    private readonly status: LiveCliStatus
  ) {}

  static detect(kind: LiveRunnerKind, input: LiveCliLookupInput): LiveCli {
    if (!isLiveGateOpen(input.liveFlag)) {
      return new LiveCli(kind, { kind: 'gate-closed' });
    }
    const found = locate(kind, input);

    return new LiveCli(kind, found === undefined ? { kind: 'missing' } : { kind: 'ready', path: found });
  }

  /** Called only inside non-skipped suites. */
  requirePath(): string {
    if (this.status.kind === 'ready') {
      return this.status.path;
    }
    if (this.status.kind === 'gate-closed') {
      throw new Error(`${LIVE_GATE_ENV} is not 1; ${OPT_IN_REASON}`);
    }
    throw new Error(`${this.kind} is not installed`);
  }

  /** The title unchanged when enabled; otherwise the title plus one bracketed skip reason. */
  suiteTitle(title: string): string {
    const reason = this.skipReason();

    return reason === undefined ? title : `${title} [skipped: ${reason}]`;
  }

  private skipReason(): string | undefined {
    if (this.status.kind === 'gate-closed') {
      return OPT_IN_REASON;
    }
    if (this.status.kind === 'missing') {
      return MISSING_REASONS[this.kind];
    }

    return undefined;
  }
}

/** Reads PATH, the home directory and FAC_LIVE once; live spec files call this at module scope. */
export function liveCliLookupFromProcess(): LiveCliLookupInput {
  const environment = processEnvironment();

  return { pathEnv: environment.PATH ?? '', home: os.homedir(), liveFlag: environment[LIVE_GATE_ENV] };
}
