import type { QueueMove } from '../queue/task-queue.js';
import type { TaskStore } from '../tasks/task-store.js';
import type { FactoryAppApi, QueuedPart } from './engine-contracts.js';

import { errorMessage, FactoryError } from './errors.js';

export interface TaskPartQueuerDeps {
  store: Pick<TaskStore, 'load' | 'readTaskFile' | 'writeTaskFile'>;
  app: Pick<FactoryAppApi, 'moveQueued' | 'newTask' | 'queue'>;
}

/**
 * Turns part files of a task folder into tasks that run one after another, the first after the task itself. The id of
 * the task made from <name>.md is kept in <name>.id, so a second call makes no second task.
 */
export class TaskPartQueuer {
  constructor(private readonly deps: TaskPartQueuerDeps) {}

  queue(taskId: string, files: readonly string[]): QueuedPart[] {
    this.deps.store.load(taskId);
    const parts: QueuedPart[] = [];

    for (const file of files) {
      const brief = this.deps.store.readTaskFile(taskId, file) ?? '';
      if (brief.trim() !== '') {
        parts.push(this.queuePart({ taskId, file, brief, after: parts.at(-1)?.taskId ?? taskId }));
      }
    }

    return parts;
  }

  private create(part: PartFile): { taskId: string; started: boolean } {
    const { taskId, file, brief, after } = part;
    try {
      const { task, started } = this.deps.app.newTask({
        title: headingOf(brief),
        brief,
        after: [after],
        parent: taskId,
      });

      return { taskId: task.id, started };
    } catch (error) {
      throw new FactoryError(`${file} of ${taskId} was not queued: ${errorMessage(error)}`);
    }
  }

  /** The order of the parts comes from their dependencies, so a failed move leaves them correct, only lower down. */
  private moveUp(taskId: string, after: string): string | undefined {
    const { app } = this.deps;
    const isAfterQueued = app.queue().some(({ view }) => view.task.id === after);
    const move: QueueMove = isAfterQueued ? { kind: 'after', targetId: after } : { kind: 'top' };

    try {
      app.moveQueued(taskId, move);

      return undefined;
    } catch (error) {
      return errorMessage(error);
    }
  }

  private queuePart(part: PartFile): QueuedPart {
    const { store } = this.deps;
    const idFile = part.file.replace(/(\.[^./]*)?$/, '.id');
    const recorded = store.readTaskFile(part.taskId, idFile)?.trim() ?? '';
    if (recorded !== '') {
      return { file: part.file, taskId: recorded, after: part.after, created: false };
    }

    const { taskId, started } = this.create(part);
    store.writeTaskFile(part.taskId, idFile, `${taskId}\n`);
    const moveFailure = started ? undefined : this.moveUp(taskId, part.after);

    return {
      file: part.file,
      taskId,
      after: part.after,
      created: true,
      ...(moveFailure === undefined ? {} : { moveFailure }),
    };
  }
}

interface PartFile {
  /** The task the part belongs to. */
  taskId: string;
  file: string;
  brief: string;
  /** Id of the task the part waits for. */
  after: string;
}

/** Text of the first line without its heading marks. */
function headingOf(markdown: string): string {
  const [firstLine = ''] = markdown.split('\n');

  return firstLine.replace(/^#+/, '').trim();
}
