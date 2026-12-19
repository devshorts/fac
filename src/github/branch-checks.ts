import { z } from 'zod';

import { parseJson } from '../config/parsing/zod-issues.js';
import { GhCli, type GhCliDeps } from './gh-cli.js';

const GH_TIMEOUT_MS = 5000;

const PASSED = 'success';
/** Every other conclusion, such as cancelled or skipped, says nothing about the code. */
const FAILED: ReadonlySet<string> = new Set(['failure', 'timed_out', 'startup_failure']);

const RunsSchema = z.array(
  z.object({
    workflowDatabaseId: z.number(),
    workflowName: z.string(),
    conclusion: z.string(),
    headSha: z.string(),
    url: z.string(),
  })
);

type WorkflowRun = z.infer<typeof RunsSchema>[number];

const WorkflowsSchema = z.array(z.object({ id: z.number(), state: z.string() }));

export interface FailedCheckRun {
  workflow: string;
  /** Full sha. */
  commit: string;
  url: string;
}

export interface BranchCheckFailure {
  run: FailedCheckRun;
  /** Newest commit on the branch and the head branches of its pull requests; the run's commit and [] when gh cannot say. */
  newest: { commit: string; headBranches: string[] };
}

export interface BranchChecks {
  /** undefined when the checks pass, there are none, or gh fails. Never throws. Each gh call is limited to 5000 ms. */
  latestFailure(input: { branch: string; cwd: string }): Promise<BranchCheckFailure | undefined>;
}

/** Reads the GitHub Actions runs that pushes to a branch started. */
export class GhBranchChecks implements BranchChecks {
  private readonly gh: GhCli;

  constructor(deps: GhCliDeps) {
    this.gh = new GhCli(deps);
  }

  async latestFailure(input: { branch: string; cwd: string }): Promise<BranchCheckFailure | undefined> {
    const { branch, cwd } = input;
    const failed = failedRuns(await this.runs(branch, cwd));
    if (failed.length === 0) {
      return undefined;
    }

    const active = await this.activeWorkflows(cwd);
    const run = failed.find(({ workflowDatabaseId }) => active?.has(workflowDatabaseId) ?? true);
    if (run === undefined) {
      return undefined;
    }

    return {
      run: { workflow: run.workflowName, commit: run.headSha, url: run.url },
      newest: (await this.newestCommit(branch, cwd)) ?? { commit: run.headSha, headBranches: [] },
    };
  }

  /** undefined when gh cannot say. */
  private async activeWorkflows(cwd: string): Promise<ReadonlySet<number> | undefined> {
    const output = await this.read(['workflow', 'list', '--all', '--limit', '200', '--json', 'id,state'], cwd);
    const workflows = output === undefined ? undefined : parseJson(WorkflowsSchema, output);

    return workflows?.ok === true
      ? new Set(workflows.value.filter(({ state }) => state === 'active').map(({ id }) => id))
      : undefined;
  }

  private async newestCommit(branch: string, cwd: string): Promise<BranchCheckFailure['newest'] | undefined> {
    const commits = 'repos/{owner}/{repo}/commits';
    const commit = (await this.read(['api', `${commits}/${encodeURIComponent(branch)}`, '--jq', '.sha'], cwd))?.trim();
    if (commit === undefined || commit === '') {
      return undefined;
    }
    const branches = await this.read(['api', `${commits}/${commit}/pulls`, '--jq', '.[].head.ref'], cwd);

    return { commit, headBranches: branches?.split('\n').filter(line => line !== '') ?? [] };
  }

  /** What gh prints; undefined when it fails, cannot start or takes too long. */
  private async read(args: string[], cwd: string): Promise<string | undefined> {
    try {
      const result = await this.gh.run(args, { cwd, timeoutMs: GH_TIMEOUT_MS });

      return result.exitCode === 0 ? result.stdout : undefined;
    } catch {
      return undefined;
    }
  }

  /** Finished runs, newest first. */
  private async runs(branch: string, cwd: string): Promise<WorkflowRun[]> {
    const filter = ['--branch', branch, '--event', 'push', '--status', 'completed', '--limit', '50'];
    const fields = Object.keys(RunsSchema.element.shape).join(',');

    const output = await this.read(['run', 'list', ...filter, '--json', fields], cwd);
    const runs = output === undefined ? undefined : parseJson(RunsSchema, output);

    return runs?.ok === true ? runs.value : [];
  }
}

/** The newest run of each workflow that passed or failed, where it failed; newest first. */
function failedRuns(runs: readonly WorkflowRun[]): WorkflowRun[] {
  const decided = runs.filter(({ conclusion }) => conclusion === PASSED || FAILED.has(conclusion));

  const newest = decided.filter(
    (run, index) => decided.findIndex(other => other.workflowDatabaseId === run.workflowDatabaseId) === index
  );

  return newest.filter(({ conclusion }) => FAILED.has(conclusion));
}
