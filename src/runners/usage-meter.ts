import type { RunTokens } from '../tasks/task-state.js';

import { addRunUsage, hasRunUsage } from '../tasks/run-usage.js';

/** Collects the usage one run's CLI reports across its result events. */
export class UsageMeter {
  private cost: number | undefined;
  private total: RunTokens = {};

  /** Sums the present fields into the running total; fields that are undefined are ignored. */
  addTokens(reported: RunTokens): void {
    this.total = addRunUsage(this.total, reported);
  }

  /** Keeps the latest reported session cost; undefined leaves an earlier value in place. */
  reportSessionCost(costUsd: number | undefined): void {
    if (costUsd !== undefined) {
      this.cost = costUsd;
    }
  }

  sessionCostUsd(): number | undefined {
    return this.cost;
  }

  /** undefined while no token field has ever been present. */
  tokens(): RunTokens | undefined {
    return hasRunUsage(this.total) ? this.total : undefined;
  }
}
