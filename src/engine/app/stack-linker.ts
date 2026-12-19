import type { PullRequest, PullRequestService } from '../../github/pull-request-service.js';
import type { TaskState } from '../../tasks/task-state.js';
import type { TaskStore } from '../../tasks/task-store.js';

import { onOneLine } from '../../config/parsing/one-line.js';
import { type StackNeighbour, type StackSectionInput, withStackSection } from '../../github/pr-stack-section.js';
import { stackChain } from '../../tasks/task-stack.js';
import { isOpen } from '../../tasks/task-state.js';
import { errorMessage } from '../errors.js';

export interface StackLinkerDeps {
  store: Pick<TaskStore, 'list' | 'load'>;
  pullRequests: Pick<PullRequestService, 'body' | 'find' | 'linkStack' | 'setBody'>;
  repoRoot: string;
  baseBranch: string;
}

/** problems: one line per description that could not be updated. */
export type StackLinkReport =
  | { kind: 'notStacked' }
  | { kind: 'linked'; numbers: number[]; output: string; problems: string[] }
  | { kind: 'notLinked'; reason: string; problems: string[] };

/** A task of the stack; pullRequest is undefined when it has none or a closed one. */
interface StackMember {
  task: TaskState;
  pullRequest: PullRequest | undefined;
}

type LinkOutcome = { kind: 'linked'; numbers: number[]; output: string } | { kind: 'notLinked'; reason: string };

/** Links the pull requests of a stack of split tasks on GitHub and names the stack in their descriptions. */
export class StackLinker {
  constructor(private readonly deps: StackLinkerDeps) {}

  /** Throws FactoryError only for an unknown task. */
  async link(taskId: string): Promise<StackLinkReport> {
    const task = this.deps.store.load(taskId);
    const tasks = this.deps.store.list();
    const chain = stackChain(task, tasks);
    if (task.parent === undefined || chain.filter(isOpen).length < 2) {
      return { kind: 'notStacked' };
    }

    const parent = { id: task.parent, title: tasks.find(({ id }) => id === task.parent)?.title };
    let members: StackMember[];
    try {
      members = await Promise.all(chain.map(member => this.memberOf(member)));
    } catch (error) {
      return { kind: 'notLinked', reason: reasonOf(error), problems: [] };
    }

    if (numbersOf(members, 'OPEN').length < 2) {
      return { kind: 'notLinked', reason: 'fewer than two of its pull requests are open', problems: [] };
    }

    const problems = await this.describe(members, parent);

    return { ...(await this.linkMembers(members)), problems };
  }

  /** Puts the stack section into each open pull request; returns one line per description it could not update. */
  private async describe(members: readonly StackMember[], parent: StackSectionInput['parent']): Promise<string[]> {
    const problems: string[] = [];

    for (const [index, { pullRequest }] of members.entries()) {
      if (pullRequest?.state !== 'OPEN') {
        continue;
      }
      const below = neighbourOf(members[index - 1]);
      const above = neighbourOf(members[index + 1]);
      try {
        await this.updateBody(pullRequest.number, { parent, below, above });
      } catch (error) {
        problems.push(reasonOf(error));
      }
    }

    return problems;
  }

  /**
   * gh refuses a call that leaves out a pull request of an existing stack, and may refuse one that has merged, so the
   * merged ones go in front only when the open ones alone fail.
   */
  private async linkMembers(members: readonly StackMember[]): Promise<LinkOutcome> {
    const open = numbersOf(members, 'OPEN');
    const merged = numbersOf(members, 'MERGED');

    const first = await this.tryLink(open);
    if (first.kind === 'linked' || merged.length === 0) {
      return first;
    }
    const second = await this.tryLink([...merged, ...open]);

    return second.kind === 'linked' ? second : first;
  }

  private async memberOf(task: TaskState): Promise<StackMember> {
    const found = await this.deps.pullRequests.find({ branch: task.branch, cwd: this.deps.repoRoot });

    return { task, pullRequest: found?.state === 'CLOSED' ? undefined : found };
  }

  private async tryLink(numbers: number[]): Promise<LinkOutcome> {
    const { baseBranch: base, pullRequests, repoRoot: cwd } = this.deps;
    try {
      return { kind: 'linked', numbers, output: await pullRequests.linkStack({ base, numbers, cwd }) };
    } catch (error) {
      return { kind: 'notLinked', reason: reasonOf(error) };
    }
  }

  private async updateBody(number: number, section: StackSectionInput): Promise<void> {
    const { pullRequests, repoRoot: cwd } = this.deps;
    const current = await pullRequests.body({ number, cwd });

    const body = withStackSection(current, section);
    if (body !== current) {
      await pullRequests.setBody({ number, body, cwd });
    }
  }
}

function neighbourOf(member: StackMember | undefined): StackNeighbour | undefined {
  return member?.pullRequest === undefined
    ? undefined
    : { taskId: member.task.id, title: member.task.title, number: member.pullRequest.number };
}

function numbersOf(members: readonly StackMember[], state: PullRequest['state']): number[] {
  return members.flatMap(({ pullRequest }) => (pullRequest?.state === state ? [pullRequest.number] : []));
}

function reasonOf(error: unknown): string {
  return onOneLine(errorMessage(error));
}
