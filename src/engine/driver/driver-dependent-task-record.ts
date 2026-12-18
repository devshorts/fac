import type { TaskState } from '../../tasks/task-state.js';
import type { DependencyWaitDecision, TaskStore } from '../../tasks/task-store.js';

import { TaskRecord, type TaskRecordDeps } from './driver-task-record.js';

interface DependentTaskRecordDeps extends TaskRecordDeps {
  store: Pick<TaskStore, 'save' | 'settleDependencyWait'>;
}

/** The record of a task that its driver can hold until other tasks let it go on. */
export class DependentTaskRecord extends TaskRecord {
  constructor(
    protected override readonly deps: DependentTaskRecordDeps,
    current: TaskState
  ) {
    super(deps, current);
  }

  /** Applies the decision to the task as on disk and goes on from the state the store wrote. */
  settleWait(decide: DependencyWaitDecision): TaskState {
    if (this.halted) {
      return this.current;
    }
    this.current = this.deps.store.settleDependencyWait(this.taskId, decide);

    return this.current;
  }
}
