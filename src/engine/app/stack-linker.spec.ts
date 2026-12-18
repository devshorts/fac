import { describe, expect, it } from 'vitest';

import type { PullRequest } from '../../github/pull-request-service.js';
import type { TaskState } from '../../tasks/task-state.js';

import { EngineFixtures } from '../../testing/engine-fixtures.js';
import { FactoryError } from '../errors.js';
import { StackLinker, type StackLinkerDeps } from './stack-linker.js';

const PARENT = EngineFixtures.task({ id: 'T-001', title: 'Add billing' });
const BOTTOM = part('T-002', 'Add the API');
const MIDDLE = part('T-003', 'Add the page', 'T-002');
const TOP = part('T-004', 'Add the export', 'T-003');

function part(id: string, title: string, below?: string): TaskState {
  return EngineFixtures.task({
    id,
    title,
    branch: `factory/${id}`,
    parent: PARENT.id,
    dependsOn: below === undefined ? [] : [below],
    ...(below === undefined ? {} : { stack: { taskId: below, branch: `factory/${below}`, landed: false } }),
  });
}

/** GitHub as the linker sees it: pull requests by branch, their bodies, and the link calls it takes. */
class StackedPullRequests {
  readonly bodies = new Map<number, string>();
  findFailure: string | undefined;
  /** Errors of the next link calls, in order; later calls pass. */
  readonly linkFailures: string[] = [];
  readonly links: { base: string; numbers: readonly number[]; cwd: string }[] = [];
  readonly lockedBodies = new Set<number>();

  readonly lookups: string[] = [];
  readonly requests = new Map<string, PullRequest>();
  readonly service: StackLinkerDeps['pullRequests'] = {
    body: ({ number }) => Promise.resolve(this.bodies.get(number) ?? ''),
    find: ({ branch }) => {
      this.lookups.push(branch);

      return this.findFailure === undefined
        ? Promise.resolve(this.requests.get(branch))
        : Promise.reject(new FactoryError(this.findFailure));
    },
    linkStack: input => {
      this.links.push(input);
      const failure = this.linkFailures.shift();

      return failure === undefined ? Promise.resolve('Stack linked') : Promise.reject(new FactoryError(failure));
    },
    setBody: ({ number, body }) => {
      if (this.lockedBodies.has(number)) {
        return Promise.reject(new FactoryError(`gh pr edit ${number} failed: locked`));
      }
      this.bodies.set(number, body);
      this.written.push(number);

      return Promise.resolve();
    },
  };
  readonly written: number[] = [];

  constructor(requests: Record<string, PullRequest>) {
    for (const [taskId, request] of Object.entries(requests)) {
      this.requests.set(`factory/${taskId}`, request);
      this.bodies.set(request.number, `Body of ${taskId}\n`);
    }
  }
}

function open(number: number): PullRequest {
  return { number, state: 'OPEN' };
}

function linker(github: StackedPullRequests, tasks: TaskState[]): StackLinker {
  const load = (id: string): TaskState => {
    const task = tasks.find(other => other.id === id);
    if (task === undefined) {
      throw new FactoryError(`No task ${id}`);
    }

    return task;
  };

  return new StackLinker({
    store: { list: () => tasks, load },
    pullRequests: github.service,
    repoRoot: '/repo',
    baseBranch: 'main',
  });
}

describe('StackLinker', () => {
  it('links three pull requests bottom to top from the middle task', async () => {
    const github = new StackedPullRequests({ 'T-002': open(12), 'T-003': open(13), 'T-004': open(14) });

    const report = await linker(github, [PARENT, TOP, MIDDLE, BOTTOM]).link('T-003');

    expect(report).toEqual({ kind: 'linked', numbers: [12, 13, 14], output: 'Stack linked', problems: [] });
    expect(github.links).toEqual([{ base: 'main', numbers: [12, 13, 14], cwd: '/repo' }]);
  });

  it('names the parent and the neighbours in every open pull request', async () => {
    const github = new StackedPullRequests({ 'T-002': open(12), 'T-003': open(13) });

    await linker(github, [PARENT, BOTTOM, MIDDLE]).link('T-003');

    expect(github.bodies.get(12)).toMatch(/^Body of T-002\n\n[^]*Part of T-001: Add billing\n\n- Above: #13 \(T-003/);
    expect(github.bodies.get(13)).toMatch(/^Body of T-003\n\n[^]*Part of T-001: Add billing\n\n- Below: #12 \(T-002/);
  });

  it('writes no description that is up to date', async () => {
    const github = new StackedPullRequests({ 'T-002': open(12), 'T-003': open(13) });
    const stack = linker(github, [PARENT, BOTTOM, MIDDLE]);
    await stack.link('T-003');

    await stack.link('T-003');

    expect(github.written).toEqual([12, 13]);
  });

  it('puts the merged pull request in front when gh refuses the open ones alone', async () => {
    const github = new StackedPullRequests({
      'T-002': { number: 12, state: 'MERGED' },
      'T-003': open(13),
      'T-004': open(14),
    });

    github.linkFailures.push('this would remove #12 from the stack');

    const report = await linker(github, [PARENT, { ...BOTTOM, status: 'done' }, MIDDLE, TOP]).link('T-004');

    expect(github.links.map(({ numbers }) => numbers)).toEqual([
      [13, 14],
      [12, 13, 14],
    ]);

    expect(report).toMatchObject({ kind: 'linked', numbers: [12, 13, 14] });
    expect(github.written).toEqual([13, 14]);
    expect(github.bodies.get(13)).toContain('- Below: #12 (T-002: Add the API)');
  });

  it('reports the first reason on one line when both tries fail', async () => {
    const github = new StackedPullRequests({
      'T-002': { number: 12, state: 'MERGED' },
      'T-003': open(13),
      'T-004': open(14),
    });

    github.linkFailures.push('stacks are off\n\nfor this repo', 'second');

    const report = await linker(github, [PARENT, { ...BOTTOM, status: 'done' }, MIDDLE, TOP]).link('T-004');

    expect(report).toEqual({ kind: 'notLinked', reason: 'stacks are off for this repo', problems: [] });
  });

  it('tries once when nothing below has merged', async () => {
    const github = new StackedPullRequests({ 'T-002': open(12), 'T-003': open(13) });
    github.linkFailures.push('no stacks here');

    const report = await linker(github, [PARENT, BOTTOM, MIDDLE]).link('T-003');

    expect(github.links).toHaveLength(1);
    expect(report).toMatchObject({ kind: 'notLinked', reason: 'no stacks here' });
  });

  it('links although one description cannot be written', async () => {
    const github = new StackedPullRequests({ 'T-002': open(12), 'T-003': open(13) });
    github.lockedBodies.add(12);

    const report = await linker(github, [PARENT, BOTTOM, MIDDLE]).link('T-003');

    expect(report).toMatchObject({ kind: 'linked', problems: ['gh pr edit 12 failed: locked'] });
    expect(github.written).toEqual([13]);
  });

  it.each([
    { name: 'without a stack', tasks: [PARENT, BOTTOM], id: 'T-002' },
    { name: 'on a done task', tasks: [PARENT, { ...BOTTOM, status: 'done' as const }, MIDDLE], id: 'T-003' },
    { name: 'without a parent', tasks: [PARENT], id: 'T-001' },
  ])('asks GitHub nothing for a task $name', async ({ tasks, id }) => {
    const github = new StackedPullRequests({});

    expect(await linker(github, tasks).link(id)).toEqual({ kind: 'notStacked' });
    expect(github.lookups).toEqual([]);
  });

  it('does not link a single open pull request', async () => {
    const github = new StackedPullRequests({ 'T-002': { number: 12, state: 'CLOSED' }, 'T-003': open(13) });

    const report = await linker(github, [PARENT, BOTTOM, MIDDLE]).link('T-003');

    expect(report).toEqual({ kind: 'notLinked', reason: 'fewer than two of its pull requests are open', problems: [] });
    expect(github.links).toEqual([]);
    expect(github.written).toEqual([]);
  });

  it('reports a failed lookup', async () => {
    const github = new StackedPullRequests({});
    github.findFailure = 'gh pr view failed: offline';

    const report = await linker(github, [PARENT, BOTTOM, MIDDLE]).link('T-003');

    expect(report).toEqual({ kind: 'notLinked', reason: 'gh pr view failed: offline', problems: [] });
  });

  it('throws for an unknown task', async () => {
    await expect(linker(new StackedPullRequests({}), []).link('T-404')).rejects.toThrow(
      new FactoryError('No task T-404')
    );
  });
});
