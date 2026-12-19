import { describe, expect, expectTypeOf, it, onTestFinished } from 'vitest';

import type { TaskState } from '../../tasks/task-state.js';
import type { KeyActionHandler } from '../key-feature.js';

import { anyString } from '../../testing/asymmetric-matchers.js';
import { DriverHarness } from '../../testing/driver-harness.js';
import { customKeys } from '../../testing/key-overrides.js';
import { untilStopMessage } from '../../views/brainstorm-text.js';
import { DEFAULT_KEY_BINDINGS } from '../key-binding-set.js';
import { GENERAL_KEY_SCOPES } from '../key-scopes.js';
import { BRAINSTORM_KEYS, type BrainstormAction } from './brainstorm-keys.js';

/** One task of a real factory, saved with `patch`, and the toggle acting on it. */
class BrainstormScene {
  readonly notices: string[] = [];

  private constructor(
    private readonly h: DriverHarness,
    readonly taskId: string
  ) {}

  static create(patch: Partial<TaskState> = {}): BrainstormScene {
    const h = DriverHarness.create({
      workflow: { stages: [{ name: 'build', description: 'Build', persona: 'builder', gate: 'human' }] },
      personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
    });

    onTestFinished(() => h.dispose());

    const task = h.newTask('A task');
    h.store.save({ ...task, ...patch });

    return new BrainstormScene(h, task.id);
  }

  inbox() {
    return this.h.store.readInbox(this.taskId, 0).events;
  }

  async press(): Promise<void> {
    const handlers = BRAINSTORM_KEYS.handlers(
      {
        app: this.h.app,
        selected: this.h.app.getTask(this.taskId),
        firstKey: (named, scope = 'dashboard') => DEFAULT_KEY_BINDINGS.firstKey(named, scope),
        controls: {
          notify: text => void this.notices.push(text),
          notifyError: text => {
            throw new Error(text);
          },
        },
      },
      undefined
    );

    await handlers['toggle-brainstorm']();
  }

  task(): TaskState {
    return this.h.task(this.taskId);
  }
}

describe('BRAINSTORM_KEYS', () => {
  it('requires a handler and a flag per action', () => {
    expectTypeOf(BRAINSTORM_KEYS.handlers).returns.toEqualTypeOf<Record<BrainstormAction, KeyActionHandler>>();
    expectTypeOf(BRAINSTORM_KEYS.changesTasks).toEqualTypeOf<Readonly<Record<BrainstormAction, boolean>>>();
  });

  it('binds H everywhere the general keys work and lists the tasks again after it', () => {
    expect(BRAINSTORM_KEYS.bindings).toMatchObject([
      { action: 'toggle-brainstorm', keys: ['H'], scopes: GENERAL_KEY_SCOPES, helpSection: 'everywhere' },
    ]);

    expect(BRAINSTORM_KEYS.changesTasks).toEqual({ 'toggle-brainstorm': true });
  });

  it('reports a key shared with another feature', () => {
    expect(customKeys({ dashboard: { 'toggle-brainstorm': ['g'] } }).conflicts()).toEqual([
      { scope: 'dashboard', key: 'g', actions: ['toggle-brainstorm', 'graph'] },
    ]);
  });
});

describe('H key', () => {
  it('turns the mode on for a queued task in place', async () => {
    const scene = BrainstormScene.create();

    await scene.press();

    expect(scene.task().brainstorm).toEqual({ untilStop: true });
    expect(scene.notices).toEqual([untilStopMessage(scene.taskId)]);
  });

  it('ends the brainstorm of a held task', async () => {
    const scene = BrainstormScene.create({
      status: 'brainstorming',
      brainstorm: { held: { next: 'gate', talked: false } },
    });

    await scene.press();

    expect(scene.inbox()).toEqual([{ type: 'brainstorm', on: false, at: anyString() }]);
    expect(scene.notices).toEqual([`Ended the brainstorm of ${scene.taskId}. Its gate is open again.`]);
  });

  it('throws the engine error for a done task', async () => {
    const scene = BrainstormScene.create({ status: 'done' });

    await expect(scene.press()).rejects.toThrow(/done/);
    expect(scene.notices).toEqual([]);
  });
});
