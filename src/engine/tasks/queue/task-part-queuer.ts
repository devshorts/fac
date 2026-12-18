import type { QueueMove } from '../../../queue/task-queue.js';
import type { TaskState } from '../../../tasks/task-state.js';
import type { TaskStore } from '../../../tasks/task-store.js';
import type { FactoryAppApi, QueuedPart } from '../../engine-contracts.js';
import type { TaskQueueService } from './task-queue-service.js';

import { errorMessage, FactoryError } from '../../errors.js';

export interface TaskPartQueuerDeps {
  store: Pick<TaskStore, 'list' | 'load' | 'readTaskFile'>;
  app: Pick<FactoryAppApi, 'newTask'>;
  queue: Pick<TaskQueueService, 'move' | 'queue'>;
}

/**
 * Turns part files of a task folder into tasks that run one after another, the first after the task itself. Each
 * task is saved with its parent and part file, so a second call finds it and makes no second task.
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

  private create(part: PartFile): CreatedPart {
    const { taskId, file, brief, after } = part;
    try {
      const { task, started } = this.deps.app.newTask({
        title: headingOf(brief),
        brief: textBelowHeading(brief),
        after: [after],
        parent: taskId,
        partFile: file,
      });

      return { taskId: task.id, started };
    } catch (error) {
      const saved = this.findTask(part);
      if (saved === undefined) {
        throw new FactoryError(`${file} of ${taskId} was not queued: ${errorMessage(error)}`);
      }

      return { taskId: saved.id, started: false, startFailure: errorMessage(error) };
    }
  }

  private findTask(part: PartFile): TaskState | undefined {
    return this.deps.store.list().find(({ parent, partFile }) => parent === part.taskId && partFile === part.file);
  }

  /** The order of the parts comes from their dependencies, so a failed move leaves them correct, only lower down. */
  private moveUp(taskId: string, after: string): string | undefined {
    const { queue } = this.deps;
    const isAfterQueued = queue.queue().some(({ view }) => view.task.id === after);
    const move: QueueMove = isAfterQueued ? { kind: 'after', targetId: after } : { kind: 'top' };

    try {
      queue.move(taskId, move);

      return undefined;
    } catch (error) {
      return errorMessage(error);
    }
  }

  private queuePart(part: PartFile): QueuedPart {
    const existing = this.findTask(part);

    if (existing !== undefined) {
      return { file: part.file, taskId: existing.id, after: part.after, created: false };
    }

    const { taskId, started, startFailure } = this.create(part);
    const moveFailure = started ? undefined : this.moveUp(taskId, part.after);

    return {
      file: part.file,
      taskId,
      after: part.after,
      created: true,
      ...(startFailure === undefined ? {} : { startFailure }),
      ...(moveFailure === undefined ? {} : { moveFailure }),
    };
  }
}

interface CreatedPart {
  taskId: string;
  /** True when the start policy started the new task at once. */
  started: boolean;
  startFailure?: string;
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

/** Everything after the first line and the blank lines that follow it. */
function textBelowHeading(markdown: string): string {
  const [, ...lines] = markdown.split('\n');
  const start = lines.findIndex(line => line.trim() !== '');

  return start === -1 ? '' : lines.slice(start).join('\n');
}
