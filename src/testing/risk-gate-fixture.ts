import { onTestFinished } from 'vitest';

import type { RiskPolicy } from '../config/schema.js';
import type { TaskState } from '../tasks/task-state.js';
import type { PersonaInput, WorkflowInput } from './temp-repo.js';

import { GhPullRequestService } from '../github/gh-pull-request-service.js';
import { DriverHarness } from './driver-harness.js';

const MERGED_FILE = 'merged';

const MERGE = `echo merged >> "$FAC_TASK_DIR/${MERGED_FILE}"`;

const PERSONAS: PersonaInput[] = [
  { name: 'builder', description: 'Builds', prompt: 'You build.', permissions: 'full' },
  { name: 'reviewer', description: 'Reviews', prompt: 'You review.', permissions: 'full' },
];

const GATE_NOTE = 'Approving merges PR #${FAC_PR_NUMBER}.';

/** Counts the PR number lookups that render a gate note. */
class CountingPullRequests extends GhPullRequestService {
  lookups = 0;

  override numberFor(): Promise<number | undefined> {
    this.lookups += 1;

    return Promise.resolve(7);
  }
}

export interface RiskGateFixtureInput {
  /** Absent: the workflow has no riskPolicy. */
  riskPolicy?: Partial<RiskPolicy>;
  /** Absent: ci has gateByRisk. */
  gateByRisk?: false;
  /** Absent: the workflow has no pathRules. */
  needsHuman?: readonly string[];
}

/**
 * build (persona, scoresRisk) -> review (persona) -> ci (gate human, gateByRisk, gateNote) -> merge (enforcesPathRules)
 * over a bare origin, with one task. The running test removes it when it ends.
 */
export class RiskGateFixture {
  readonly h: DriverHarness;
  readonly taskId: string;
  private readonly pullRequests: CountingPullRequests[] = [];

  constructor({ riskPolicy, gateByRisk, needsHuman }: RiskGateFixtureInput = {}) {
    const workflow: WorkflowInput = {
      ...(riskPolicy === undefined ? {} : { riskPolicy }),
      ...(needsHuman === undefined ? {} : { pathRules: { 'needs-human': [...needsHuman] } }),
      stages: [
        { name: 'build', description: 'Build', persona: 'builder', scoresRisk: true },
        { name: 'review', description: 'Review', persona: 'reviewer' },
        {
          name: 'ci',
          description: 'Watch CI',
          run: 'true',
          gate: 'human',
          gateByRisk: gateByRisk ?? true,
          gateNote: GATE_NOTE,
        },
        { name: 'merge', description: 'Merge', run: MERGE, enforcesPathRules: true },
      ],
    };

    this.h = DriverHarness.create({
      workflow,
      personas: PERSONAS,
      pullRequests: deps => {
        const pullRequests = new CountingPullRequests(deps);
        this.pullRequests.push(pullRequests);

        return pullRequests;
      },
    });

    onTestFinished(() => this.h.dispose());

    const { repo } = this.h;
    repo.commitIn(repo.root, { files: { 'src/index.ts': 'export {};\n' }, message: 'add files' });
    repo.addBareOrigin();
    this.taskId = this.h.newTask().id;
  }

  approve(): void {
    this.h.app.approve(this.taskId, 'cli');
  }

  /**
   * Queues a builder run that commits `files` and ends its message with `signals`, then a reviewer run that ends with
   * `reviewSignals`.
   */
  build(input: { signals: string; files?: Record<string, string>; reviewSignals?: string }): void {
    const files = input.files ?? { 'src/a.ts': 'export const a = 1;\n' };

    this.h.runner.enqueue({
      turns: [
        {
          text: `Built.\n${input.signals}`,
          during: ({ cwd }) => {
            this.h.repo.commitIn(cwd, { files, message: 'task change' });
          },
        },
      ],
    });

    this.h.runner.enqueue({ turns: [{ text: `Reviewed.\n${input.reviewSignals ?? 'VERDICT: PASS'}` }] });
  }

  drive(): Promise<TaskState> {
    return this.h.drive(this.taskId);
  }

  /** How many times the merge stage merged the task. */
  mergeCount(): number {
    const lines = this.h.taskFile(this.taskId, MERGED_FILE)?.trim().split('\n');

    return lines?.length ?? 0;
  }

  /** How many times a gate note looked up the PR number. */
  prLookups(): number {
    return this.pullRequests.reduce((sum, pullRequests) => sum + pullRequests.lookups, 0);
  }
}
