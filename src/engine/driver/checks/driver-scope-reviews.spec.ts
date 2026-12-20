import { describe, expect, it, onTestFinished } from 'vitest';

import type { RunRecord, TaskState } from '../../../tasks/task-state.js';
import type { ScriptedRun } from '../../../testing/fake-runner.js';
import type { PersonaInput, WorkflowInput } from '../../../testing/temp-repo.js';

import { scopedFileName } from '../../../config/personas/scoped-persona.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { Rendezvous } from '../../../testing/rendezvous.js';
import { SCOPE_FOLDERS, ScopeFixture } from '../../../testing/scope-fixture.js';

const { inner, unrelated } = SCOPE_FOLDERS;

const MEET_TIMEOUT_MS = 3000;
const NOTES = '- Amounts use integer cents.';
const SCOPED_REVIEW = scopedFileName('review.md', inner);

type StageInput = WorkflowInput['stages'][number];

const PLAN: StageInput = { name: 'plan', description: 'Plan', persona: 'planner' };
const BUILD: StageInput = { name: 'build', description: 'Build', persona: 'builder' };
const REVIEWER = { persona: 'reviewer', perScope: { writes: ['review.md'] } };

const REVIEW: StageInput = {
  name: 'review',
  description: 'Review',
  personas: [REVIEWER],
  onFail: 'build',
  maxLoops: 1,
};

const PERSONAS: PersonaInput[] = [
  { name: 'planner', description: 'Plans', prompt: 'You plan.', writes: ['plan.md'] },
  { name: 'builder', description: 'Builds', prompt: 'You build.', permissions: 'full' },
  {
    name: 'reviewer',
    description: 'Reviews',
    prompt: 'You review.',
    verdict: true,
    reads: ['plan.md', 'review.md'],
    writes: ['review.md', 'summary.md'],
  },
];

/** A repo with scope files, whose `fac` writes its arguments to fac-calls. */
class ScopeReviewDriver {
  readonly h: DriverHarness;

  constructor(input: { files: Record<string, string>; stages: WorkflowInput['stages']; check?: string }) {
    const vars: Record<string, string> = input.check === undefined ? {} : { check: input.check };

    this.h = DriverHarness.create({
      workflow: { plannedFilesIn: 'plan.md', vars, stages: input.stages },
      personas: PERSONAS,
      cliArgv: ['sh', '-c', 'echo "$@" >> "$FAC_TASK_DIR/fac-calls"', 'fac'],
    });

    onTestFinished(() => this.h.dispose());

    this.h.repo.commitIn(this.h.repo.root, {
      files: { 'README.md': 'scoped\n', ...input.files },
      message: 'add scopes',
    });
  }

  /** The runs of the review stage. */
  static reviews(task: TaskState): RunRecord[] {
    return task.runs.filter(run => run.stage === 'review');
  }

  static rootReview(verdict = 'PASS', options: Pick<ScriptedRun['turns'][number], 'during'> = {}): ScriptedRun {
    const files = { 'review.md': 'root review\n', 'summary.md': 'summary\n' };

    return { turns: [{ text: `Reviewed.\nVERDICT: ${verdict}`, files, ...options }] };
  }

  static scopeReview(
    verdict = 'PASS',
    options: Pick<ScriptedRun['turns'][number], 'during' | 'files'> = {}
  ): ScriptedRun {
    const files = { [SCOPED_REVIEW]: `scope review ${verdict}\n` };

    return { turns: [{ text: `Reviewed.\nVERDICT: ${verdict}`, files, ...options }] };
  }

  build(): ScriptedRun {
    return { turns: [{ text: 'Built.' }] };
  }

  facCalls(task: TaskState): string | undefined {
    return this.h.taskFile(task.id, 'fac-calls');
  }

  /** Queues a planner run whose plan names `files`, then a builder run. */
  planAndBuild(...files: string[]): void {
    const plan = files.map(file => `Change \`${file}\`.`).join('\n');

    this.h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': `${plan}\n` } }] }, this.build());
  }

  prompt(run: number): string {
    const request = this.h.runner.runs[run]?.request;
    if (request === undefined) {
      throw new Error(`run ${run} did not start`);
    }

    return request.firstMessage;
  }
}

function twoScopes(): Record<string, string> {
  return { ...ScopeFixture.files(inner, { review: NOTES }), ...ScopeFixture.files(unrelated) };
}

describe('the reviewer runs of touched scopes', () => {
  it('runs one more reviewer for the scope with notes, at the same time as the root reviewer', async () => {
    const scoped = new ScopeReviewDriver({ files: twoScopes(), stages: [PLAN, BUILD, REVIEW] });
    const task = scoped.h.newTask();
    const meeting = new Rendezvous(2, MEET_TIMEOUT_MS);
    const during = () => meeting.arrive();

    scoped.planAndBuild(`${inner}/x.ts`, `${unrelated}/x.ts`);

    scoped.h.runner.enqueue(
      ScopeReviewDriver.rootReview('PASS', { during }),
      ScopeReviewDriver.scopeReview('PASS', { during })
    );

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(ScopeReviewDriver.reviews(done).map(run => run.scope)).toEqual([undefined, inner]);
    expect(scoped.h.taskFile(task.id, SCOPED_REVIEW)).toBe('scope review PASS\n');

    const scopePrompt = scoped.prompt(3);
    expect(scopePrompt).toContain('## Scope review');
    expect(scopePrompt).toContain(NOTES);
    expect(scopePrompt).toContain(`Judge only the changes under ${inner}/. Do not write summary.md.`);
    expect(scopePrompt).toContain(scopedFileName('notes.md', inner));
    expect(scopePrompt).not.toContain('gate.');
    expect(scoped.prompt(2)).not.toContain('## Scope review');
  });

  it('fails a scope run that does not write its scoped file', async () => {
    const scoped = new ScopeReviewDriver({ files: twoScopes(), stages: [PLAN, BUILD, REVIEW] });
    const task = scoped.h.newTask();

    scoped.planAndBuild(`${inner}/x.ts`);

    scoped.h.runner.enqueue(
      ScopeReviewDriver.rootReview(),
      ScopeReviewDriver.scopeReview('PASS', { files: { 'review.md': 'wrong file\n' } }),
      scoped.build(),
      ScopeReviewDriver.rootReview(),
      ScopeReviewDriver.scopeReview()
    );

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(scoped.prompt(4)).toContain(`reviewer for ${inner} did not write ${SCOPED_REVIEW}`);
  });

  it('sends the task back once with feedback that names the scope when the scope run fails', async () => {
    const scoped = new ScopeReviewDriver({ files: twoScopes(), stages: [PLAN, BUILD, REVIEW] });
    const task = scoped.h.newTask();

    scoped.planAndBuild(`${inner}/x.ts`);

    scoped.h.runner.enqueue(
      ScopeReviewDriver.rootReview(),
      ScopeReviewDriver.scopeReview('FAIL'),
      scoped.build(),
      ScopeReviewDriver.rootReview(),
      ScopeReviewDriver.scopeReview()
    );

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(scoped.prompt(4)).toContain(`reviewer for ${inner} verdict FAIL`);
    expect(scoped.prompt(4)).toContain(`## ${SCOPED_REVIEW}\n\nscope review FAIL`);
    expect(ScopeReviewDriver.reviews(done).map(run => run.round)).toEqual([1, 1, 2, 2]);

    const reReview = scoped.prompt(6);
    expect(reReview).toContain(`/${SCOPED_REVIEW}`);
    expect(reReview).not.toContain('/review.md');
  });

  it('moves the scope run to the escalation step of its entry', async () => {
    const escalating = { ...REVIEWER, escalate: [{ after: 1, model: 'opus' }] };
    const review: StageInput = { name: 'review', description: 'Review', personas: [escalating] };
    const scoped = new ScopeReviewDriver({ files: twoScopes(), stages: [PLAN, BUILD, review] });
    const task = scoped.h.newTask();

    scoped.planAndBuild(`${inner}/x.ts`);

    scoped.h.runner.enqueue(
      ScopeReviewDriver.rootReview(),
      ScopeReviewDriver.scopeReview('FAIL'),
      ScopeReviewDriver.rootReview(),
      ScopeReviewDriver.scopeReview()
    );

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(ScopeReviewDriver.reviews(done).at(-1)).toMatchObject({ scope: inner, model: 'opus', escalatedAfter: 1 });
  });

  it('reviews and checks a scope that the change touches though the plan does not name it', async () => {
    const scoped = new ScopeReviewDriver({
      files: {
        ...ScopeFixture.files(inner),
        ...ScopeFixture.files(unrelated, { checks: ['make test'], review: NOTES }),
      },
      check: 'true',
      stages: [
        PLAN,
        { name: 'stray', description: 'Stray', run: `echo x > ${unrelated}/x.ts` },
        { name: 'review', description: 'Review', personas: [REVIEWER] },
        { name: 'check', description: 'Check', run: 'sh -c "$FAC_VAR_CHECK"' },
      ],
    });

    const task = scoped.h.newTask();

    scoped.h.runner.enqueue(
      { turns: [{ text: 'Planned.', files: { 'plan.md': `Change \`${inner}/x.ts\`.\n` } }] },
      ScopeReviewDriver.rootReview(),
      { turns: [{ text: 'VERDICT: PASS', files: { [scopedFileName('review.md', unrelated)]: 'ok\n' } }] }
    );

    const done = await scoped.h.drive(task.id);

    expect(done.status).toBe('done');
    expect(ScopeReviewDriver.reviews(done).map(run => run.scope)).toEqual([undefined, unrelated]);
    expect(scoped.facCalls(task)).toBe('check-scopes T-001\n');
  });

  it('fails the task with the scope file and perScope when no entry has perScope', async () => {
    const review: StageInput = { name: 'review', description: 'Review', personas: [{ persona: 'reviewer' }] };
    const scoped = new ScopeReviewDriver({ files: twoScopes(), stages: [PLAN, BUILD, review] });
    const task = scoped.h.newTask();

    scoped.h.runner.enqueue({ turns: [{ text: 'Planned.', files: { 'plan.md': `Change \`${inner}/x.ts\`.\n` } }] });

    const failed = await scoped.h.drive(task.id);

    expect(failed).toMatchObject({ status: 'failed', stage: 'build' });
    expect(failed.note).toContain(`${inner}/.factory/scope.yaml review: review needs a persona entry with perScope`);
  });
});
