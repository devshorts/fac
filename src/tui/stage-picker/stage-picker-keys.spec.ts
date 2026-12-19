import { describe, expect, expectTypeOf, it, onTestFinished } from 'vitest';

import type { TaskStatus } from '../../tasks/task-state.js';
import type { KeyActionHandler } from '../key-feature.js';

import { anyString } from '../../testing/asymmetric-matchers.js';
import { DriverHarness } from '../../testing/driver-harness.js';
import { customKeys } from '../../testing/key-overrides.js';
import { RecordingStagePicker } from '../../testing/recording-stage-picker.js';
import { DEFAULT_KEY_BINDINGS, type KeyBindingSet } from '../key-binding-set.js';
import { STAGE_PICKER_KEYS, type StagePickerAction } from './stage-picker-keys.js';

/** One task of a real factory, and the picker's handlers acting on it. */
class PickerScene {
  readonly notices: string[] = [];

  readonly picker: RecordingStagePicker;
  readonly taskId: string;
  private readonly h: DriverHarness;
  private readonly keys: KeyBindingSet;

  private constructor(parts: { h: DriverHarness; taskId: string; picker: RecordingStagePicker; keys: KeyBindingSet }) {
    this.h = parts.h;
    this.taskId = parts.taskId;
    this.picker = parts.picker;
    this.keys = parts.keys;
  }

  /** A task at `stage` (the workflow has only build); `open` starts with that stage highlighted. */
  static create(input: { status: TaskStatus; stage?: string; open?: boolean; keys?: KeyBindingSet }): PickerScene {
    const h = DriverHarness.create({
      workflow: { stages: [{ name: 'build', description: 'Build', persona: 'builder', gate: 'human' }] },
      personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
    });

    onTestFinished(() => h.dispose());

    const { status, stage = 'build', open = false, keys = DEFAULT_KEY_BINDINGS } = input;
    const task = h.newTask(`A ${status} task`);
    h.store.save({ ...task, status, stage });
    const picker = new RecordingStagePicker(open ? { taskId: task.id, stage } : undefined);

    return new PickerScene({ h, taskId: task.id, picker, keys });
  }

  inbox() {
    return this.h.store.readInbox(this.taskId, 0).events;
  }

  async press(action: StagePickerAction): Promise<void> {
    const handlers = STAGE_PICKER_KEYS.handlers(
      {
        app: this.h.app,
        selected: this.h.app.getTask(this.taskId),
        firstKey: (named, scope = 'dashboard') => this.keys.firstKey(named, scope),
        controls: {
          notify: text => void this.notices.push(text),
          notifyError: text => {
            throw new Error(text);
          },
        },
      },
      this.picker
    );

    await handlers[action]();
  }
}

describe('STAGE_PICKER_KEYS', () => {
  it('requires a handler and a flag per action', () => {
    expectTypeOf(STAGE_PICKER_KEYS.handlers).returns.toEqualTypeOf<Record<StagePickerAction, KeyActionHandler>>();
    expectTypeOf(STAGE_PICKER_KEYS.changesTasks).toEqualTypeOf<Readonly<Record<StagePickerAction, boolean>>>();
  });

  it('lists the tasks again only after a resume', () => {
    expect(STAGE_PICKER_KEYS.changesTasks).toEqual({
      'resume-from': false,
      'stage-prev': false,
      'stage-next': false,
      'stage-resume': true,
      'stage-cancel': false,
    });
  });

  it('reports a key shared with another feature', () => {
    expect(customKeys({ dashboard: { 'resume-from': ['g'] } }).conflicts()).toEqual([
      { scope: 'dashboard', key: 'g', actions: ['resume-from', 'graph'] },
    ]);
  });
});

describe('b key', () => {
  it('opens the stage picker for a blocked task with the stages it can go back to', async () => {
    const scene = PickerScene.create({ status: 'blocked' });

    await scene.press('resume-from');

    expect(scene.picker.opened).toEqual([{ taskId: scene.taskId, stages: ['build'] }]);
    expect(scene.inbox()).toEqual([]);
  });

  it.each([
    { name: 'the default key', keys: DEFAULT_KEY_BINDINGS, key: 'b' },
    { name: 'the first remapped key', keys: customKeys({ dashboard: { 'resume-from': ['z', 'Z'] } }), key: 'z' },
  ])('only notifies for a task that is not paused, blocked or failed, naming $name', async ({ keys, key }) => {
    const scene = PickerScene.create({ status: 'ready', keys });

    await scene.press('resume-from');

    expect(scene.picker.opened).toEqual([]);

    expect(scene.notices).toEqual([`${scene.taskId} is ready; ${key} resumes only a paused, blocked or failed task.`]);
  });

  it('refuses a task whose stage is not in the workflow', async () => {
    const scene = PickerScene.create({ status: 'blocked', stage: 'ghost' });

    await scene.press('resume-from');

    expect(scene.picker.opened).toEqual([]);
    expect(scene.notices).toEqual(['Stage "ghost" is not in the workflow; check .factory/factory.yaml']);
  });
});

describe('stage picker', () => {
  it('left and right move the highlight', async () => {
    const scene = PickerScene.create({ status: 'blocked', open: true });

    await scene.press('stage-prev');
    await scene.press('stage-next');

    expect(scene.picker.moves).toEqual([-1, 1]);
  });

  it('enter closes the picker and resumes from the highlighted stage', async () => {
    const scene = PickerScene.create({ status: 'blocked', open: true });

    await scene.press('stage-resume');

    expect(scene.picker.closes).toBe(1);
    expect(scene.inbox()).toEqual([{ type: 'resume', from: 'build', at: anyString() }]);
    expect(scene.notices).toEqual([`Resumed ${scene.taskId} from build. A driver started for it.`]);
  });

  it('esc closes the picker without writing to the inbox', async () => {
    const scene = PickerScene.create({ status: 'blocked', open: true });

    await scene.press('stage-cancel');

    expect(scene.picker.closes).toBe(1);
    expect(scene.inbox()).toEqual([]);
    expect(scene.notices).toEqual(['Cancelled.']);
  });
});
