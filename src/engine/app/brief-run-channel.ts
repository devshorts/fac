import type { RunChannel, RunControl } from '../../runners/runner.js';
import type { TaskState } from '../../tasks/task-state.js';
import type { TaskStore } from '../../tasks/task-store.js';

import { controlOf } from '../driver/run-control.js';

/**
 * Lets the inbox end a brief agent's run. It consumes nothing: the driver still has to apply the control events, and
 * messages wait for the next turn, because the chat shows a run's whole output at the time the run started.
 */
export class BriefRunChannel implements RunChannel {
  constructor(
    private readonly store: Pick<TaskStore, 'readInbox'>,
    private readonly task: Pick<TaskState, 'id' | 'inboxCursor'>,
    private readonly interrupted: () => boolean
  ) {}

  control(): RunControl {
    if (this.interrupted()) {
      return 'stop';
    }

    return controlOf(this.store.readInbox(this.task.id, this.task.inboxCursor).events);
  }

  takeMessages(): string[] {
    return [];
  }
}
