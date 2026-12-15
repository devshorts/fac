import { addRunUsage, hasRunUsage } from '../tasks/run-usage.js';
import type { RunTokens } from '../tasks/task-state.js';

/** Collects the usage one run's CLI reports across its result events. */
export class UsageMeter {
  private total: RunTokens = {};
  private cost: number | undefined;

  /** Sums the present fields into the running total; fields that are undefined are ignored. */
  addTokens(reported: RunTokens): void {
    this.total = addRunUsage(this.total, reported);
  }

  /** Keeps the latest reported session cost; undefined leaves an earlier value in place. */
  reportSessionCost(costUsd: number | undefined): void {
    if (costUsd !== undefined) this.cost = costUsd;
  }

  /** undefined while no token field has ever been present. */
  tokens(): RunTokens | undefined {
    return hasRunUsage(this.total) ? this.total : undefined;
  }

  sessionCostUsd(): number | undefined {
    return this.cost;
  }
}
