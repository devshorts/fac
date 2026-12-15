import type { ShellRunner, ShellRunRequest, ShellRunResult } from '../process/process-launcher.js';
import type { SettableClockEnv } from './settable-clock-env.js';

/** A ShellRunner that moves a settable clock forward by a fixed step each time a command finishes. */
export class ClockAdvancingShellRunner implements ShellRunner {
  constructor(
    private readonly inner: ShellRunner,
    private readonly clock: SettableClockEnv,
    private readonly stepMs: number
  ) {}

  async run(request: ShellRunRequest): Promise<ShellRunResult> {
    const result = await this.inner.run(request);
    this.clock.setNow(new Date(this.clock.now().getTime() + this.stepMs));

    return result;
  }
}
