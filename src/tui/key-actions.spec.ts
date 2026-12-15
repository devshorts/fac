import { afterEach, describe, expect, it } from 'vitest';

import type { TaskStatus } from '../tasks/task-state.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { keyActionHandlers, type TuiControls } from './key-actions.js';

const harnesses: DriverHarness[] = [];

function harness(): DriverHarness {
  const created = DriverHarness.create({
    workflow: { stages: [{ name: 'build', description: 'Build', persona: 'builder' }] },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });
  harnesses.push(created);
  return created;
}

afterEach(() => {
  harnesses.splice(0).forEach((created) => created.dispose());
});

class RecordingControls implements TuiControls {
  readonly notices: string[] = [];

  notify(text: string): void {
    this.notices.push(text);
  }
  askLine(): void {}
  moveSelection(): void {}
  toggleAll(): void {}
  showHelp(): void {}
  quit(): void {}
  advanceFile(): void {}
}

async function pressPause(h: DriverHarness, taskId: string): Promise<string[]> {
  const controls = new RecordingControls();
  const handlers = keyActionHandlers({
    app: h.app,
    selected: h.app.getTask(taskId),
    nextFile: undefined,
    launcher: { editor: 'true', handoff: { run: () => Promise.resolve(0) } },
    clipboard: { copy: () => undefined },
    controls,
  });
  await handlers.pause();
  return controls.notices;
}

function taskWithStatus(h: DriverHarness, status: TaskStatus): string {
  const task = h.newTask(`A ${status} task`);
  h.store.save({ ...task, status });
  return task.id;
}

function inboxTypes(h: DriverHarness, taskId: string): string[] {
  return h.store.readInbox(taskId, 0).events.map((event) => event.type);
}

describe('p key', () => {
  it.each<TaskStatus>(['paused', 'blocked', 'failed'])('resumes a %s task', async (status) => {
    const h = harness();
    const taskId = taskWithStatus(h, status);

    const notices = await pressPause(h, taskId);

    expect(inboxTypes(h, taskId)).toEqual(['resume']);
    expect(notices).toEqual([`Resumed ${taskId}.`]);
  });

  it('starts a ready task that has no driver', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'ready');

    const notices = await pressPause(h, taskId);

    expect(h.starter.started).toEqual([taskId]);
    expect(notices).toEqual([`Started ${taskId}.`]);
  });

  it('pauses a running task', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'running');
    h.store.acquireLock(taskId);

    const notices = await pressPause(h, taskId);

    expect(inboxTypes(h, taskId)).toEqual(['pause']);
    expect(notices).toEqual([`Pausing ${taskId} after the current turn.`]);
  });
});
