import fs from 'node:fs';

import type { FactoryConfig } from '../../../config/schema.js';
import type { RuntimeEnv } from '../../../env/runtime-env.js';
import type { GitService } from '../../../git/git-service.js';
import type { FactoryPaths } from '../../../paths/factory-paths.js';
import type { SplitEntry, SplitProposal } from '../../../tasks/split-proposal.js';
import type { GateSource, InboxEvent, TaskState } from '../../../tasks/task-state.js';
import type { TaskStore } from '../../../tasks/task-store.js';
import type { DriverStarter } from '../../driver/detached-driver-starter.js';
import type { SplitReport } from '../../engine-contracts.js';
import type { TaskQueueService } from '../queue/task-queue-service.js';
import type { TaskCreator } from '../task-creator.js';

import { canProposeSplit } from '../../../config/schema.js';
import { tasksById } from '../../../queue/task-queue.js';
import { creationOrder, SPLIT_FILE } from '../../../tasks/split-proposal.js';
import { isOpen } from '../../../tasks/task-state.js';
import { errorMessage, FactoryError } from '../../errors.js';
import { applyInboxEvent } from '../../transitions/transitions.js';
import { findStage } from '../../workflow/stage-lookup.js';
import { configForTask } from '../../workflow/task-workflow.js';
import { readSplitProposal } from './split-proposal-reader.js';

type SplitEvent = Extract<InboxEvent, { type: 'split' }>;

export interface TaskSplitterDeps {
  paths: FactoryPaths;
  config: FactoryConfig;
  store: TaskStore;
  git: GitService;
  env: RuntimeEnv;
  queue: Pick<TaskQueueService, 'replaceDependency' | 'reserveRanksAt' | 'setHold' | 'startEligible'>;
  creator: Pick<TaskCreator, 'create' | 'discard'>;
  driverStarter: Pick<DriverStarter, 'start'>;
}

type TasksByKey = ReadonlyMap<string, TaskState>;

/** A split whose tasks are still held. */
type HeldSplit = Omit<SplitReport, 'started'>;

/** What creating a task needs besides its entry. */
interface CreationContext {
  parent: TaskState;
  /** Queue rank by entry key. */
  ranks: ReadonlyMap<string, string>;
  /** Open tasks the split task waits for. */
  inherited: readonly string[];
}

/**
 * Replaces a task with the tasks its stage proposed. It works under the task's driver lock, and the inbox event is the
 * point of no return: an error before it removes every task made so far, and after it the task counts as split, so a
 * step that fails is reported and the others still run. The new tasks stay held until all of them exist and are linked,
 * so that no other process starts one too early.
 */
export class TaskSplitter {
  constructor(private readonly deps: TaskSplitterDeps) {}

  proposedSplit(taskId: string): SplitProposal {
    return this.requireSplit(this.deps.store.load(taskId));
  }

  split(taskId: string, source: GateSource): SplitReport {
    const { store } = this.deps;
    store.load(taskId);

    const lock = store.acquireLock(taskId);
    if (lock === undefined) {
      throw new FactoryError(
        `${taskId} has a running driver; wait until it rests, then run \`fac split ${taskId}\` again.`
      );
    }

    let held: HeldSplit;
    try {
      const parent = store.load(taskId);
      held = this.splitParent(parent, this.requireSplit(parent), source);
    } finally {
      lock.release();
    }

    return this.startTasks(held);
  }

  private createTask(entry: SplitEntry, created: TasksByKey, context: CreationContext): TaskState {
    const { store, creator } = this.deps;
    const { parent, ranks, inherited } = context;
    const waitsForEntry = entry.dependsOn.some(dependency => created.has(dependency));
    const named = entry.dependsOn.map(dependency => created.get(dependency)?.id ?? dependency);

    return creator.create({
      id: store.allocateId(),
      title: entry.title,
      brief: store.readTaskFile(parent.id, entry.briefFile) ?? '',
      kind: 'change',
      size: entry.size,
      queueRank: ranks.get(entry.key) ?? '',
      dependsOn: [...new Set(waitsForEntry ? named : [...named, ...inherited])],
      hold: { source: 'queue', reason: `being created from the split of ${parent.id}` },
      parent: parent.id,
    });
  }

  /** Adds each task to `created` as soon as it exists, so the caller can remove them when a later one fails. */
  private createTasks(parent: TaskState, split: SplitProposal, created: Map<string, TaskState>): void {
    const ranks = this.deps.queue.reserveRanksAt({ rank: parent.queueRank, count: split.tasks.length });

    const context: CreationContext = {
      parent,
      ranks: new Map(split.tasks.map(({ key }, index) => [key, ranks[index] ?? ''])),
      inherited: this.openDependencies(parent),
    };

    for (const entry of creationOrder(split)) {
      created.set(entry.key, this.createTask(entry, created, context));
    }
  }

  private openDependencies(task: TaskState): string[] {
    const byId = tasksById(this.deps.store.list());

    return task.dependsOn.filter(id => {
      const dependency = byId.get(id);

      return dependency !== undefined && isOpen(dependency);
    });
  }

  private recordSplit(parent: TaskState, input: { tasks: string[]; source: GateSource }): SplitEvent {
    const event: SplitEvent = { type: 'split', stage: parent.stage, at: this.deps.env.now().toISOString(), ...input };
    this.deps.store.appendInbox(parent.id, event);

    return event;
  }

  /** Why the worktree stays; undefined when it is gone. A failure is reported, because the split is already done. */
  private removeCleanWorktree(task: TaskState): string | undefined {
    const { git, paths } = this.deps;
    const worktreePath = paths.absolute(task.worktree);
    if (!fs.existsSync(worktreePath)) {
      return undefined;
    }

    try {
      if (!git.isClean(worktreePath)) {
        return 'it has uncommitted changes';
      }
      git.removeWorktree({ repoRoot: paths.repoRoot, worktreePath, force: false });

      return undefined;
    } catch (error) {
      return errorMessage(error);
    }
  }

  private requireSplit(task: TaskState): SplitProposal {
    const { store, config } = this.deps;
    const { id, stage, status, inboxCursor } = task;
    if (status !== 'awaiting_gate') {
      throw new FactoryError(
        `Cannot split ${id}: it is ${status} (allowed when awaiting_gate). See \`fac status ${id}\`.`
      );
    }
    if (!canProposeSplit(findStage(configForTask(config, task).workflow, stage))) {
      throw new FactoryError(`${id} waits at "${stage}", which proposes no split.`);
    }
    if (store.readInbox(id, inboxCursor).events.length > 0) {
      throw new FactoryError(`${id} has an answer its driver has not read yet; wait until it rests, then try again.`);
    }

    const read = readSplitProposal(store, id);
    if (read.kind === 'none') {
      throw new FactoryError(`${id} has no proposed split: there is no ${SPLIT_FILE} in its folder.`);
    }
    if (read.kind === 'invalid') {
      throw new FactoryError(`Cannot split ${id}: ${read.reason}`);
    }

    return read.split;
  }

  /** Starts a driver to apply the recorded event when this process could not save it. */
  private saveInDriver(taskId: string): string[] {
    if (this.deps.store.load(taskId).status === 'split') {
      return [];
    }

    return attempt(
      () => {
        this.deps.driverStarter.start(taskId, 'at-once');
      },
      reason => `Could not start that driver: ${reason}. Run \`fac drive ${taskId}\`.`
    );
  }

  /** Ends the task. The cursor passes every event, as no later one can change a split task. */
  private saveSplit(parent: TaskState, event: SplitEvent): void {
    const { store, config } = this.deps;
    const { workflow } = configForTask(config, parent);
    const { task } = applyInboxEvent({ task: parent, workflow, event, now: event.at });

    store.save({ ...task, inboxCursor: store.readInbox(parent.id, parent.inboxCursor).nextCursor });
  }

  private splitParent(parent: TaskState, split: SplitProposal, source: GateSource): HeldSplit {
    const created = new Map<string, TaskState>();
    let event: SplitEvent;
    try {
      this.createTasks(parent, split, created);
      event = this.recordSplit(parent, { tasks: inSplitOrder(split, created).map(({ taskId }) => taskId), source });
    } catch (error) {
      created.forEach(task => {
        this.deps.creator.discard(task);
      });

      throw error;
    }

    const unfinished = [
      ...attempt(
        () => {
          this.saveSplit(parent, event);
        },
        reason => `Could not save ${parent.id} as split: ${reason}. A driver saves it instead.`
      ),
      ...attempt(
        () => {
          this.deps.queue.replaceDependency(parent.id, event.tasks);
        },
        reason =>
          `The tasks that wait for ${parent.id} still do: ${reason}. ` +
          `Make each wait for the new tasks with \`fac queue after\`, and drop ${parent.id} with \`--remove\`.`
      ),
    ];

    const worktreeKept = this.removeCleanWorktree(parent);

    return {
      taskId: parent.id,
      created: inSplitOrder(split, created),
      unfinished,
      ...(worktreeKept === undefined ? {} : { worktreeKept }),
    };
  }

  /** Releases the new tasks one by one, so one that another process holds keeps none of the others from starting. */
  private startTasks(held: HeldSplit): SplitReport {
    const { queue } = this.deps;

    const notSaved = this.saveInDriver(held.taskId);

    const notReleased = held.created.flatMap(({ taskId }) =>
      attempt(
        () => {
          queue.setHold(taskId, undefined);
        },
        reason => `Could not release ${taskId}: ${reason} If it is still queued, run \`fac queue release ${taskId}\`.`
      )
    );

    let started: string[] = [];

    const notStarted = attempt(
      () => {
        started = queue.startEligible();
      },
      reason => `Could not start the new tasks: ${reason}. Start one with \`fac resume\`.`
    );

    return { ...held, started, unfinished: [...held.unfinished, ...notSaved, ...notReleased, ...notStarted] };
  }
}

/** Runs a step; [] when it succeeds, else its description of the failure. */
function attempt(step: () => void, describe: (reason: string) => string): string[] {
  try {
    step();

    return [];
  } catch (error) {
    return [describe(errorMessage(error))];
  }
}

function inSplitOrder({ tasks }: SplitProposal, created: TasksByKey): SplitReport['created'] {
  return tasks.flatMap(({ key }) => {
    const task = created.get(key);

    return task === undefined ? [] : [{ key, taskId: task.id, title: task.title, dependsOn: task.dependsOn }];
  });
}
