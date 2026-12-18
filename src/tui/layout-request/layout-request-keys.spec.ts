import { describe, expect, expectTypeOf, it } from 'vitest';

import type { KeyActionHandler } from '../key-feature.js';

import { FactoryError } from '../../engine/errors.js';
import { FactoryPaths } from '../../paths/factory-paths.js';
import { tuiTestConfig } from '../../testing/fake-factory-app.js';
import { customKeys } from '../../testing/key-overrides.js';
import { pane, row } from '../../testing/layout-trees.js';
import { UiConfigFixture } from '../../testing/ui-config-fixture.js';
import { UnsuppliedFactoryApp } from '../../testing/unsupplied-factory-app.js';
import { DEFAULT_KEY_BINDINGS, type KeyBindingSet } from '../key-binding-set.js';
import { DEFAULT_LAYOUT } from '../layout/default-layout.js';
import { LAYOUT_REQUEST_KEYS, type LayoutRequestAction } from './layout-request-keys.js';

const SIDE_BY_SIDE = { ...DEFAULT_LAYOUT, dashboard: row(pane('task-list'), pane('task-detail')) };
const UNBOUND = customKeys({ dashboard: { 'reset-layout': [], 'undo-layout': [] } });

/** The feature's handlers over a real layout store; the request itself is only recorded. */
class LayoutKeysScene {
  inputsOpened = 0;
  readonly notices: string[] = [];
  refreshes = 0;
  stops = 0;

  constructor(
    readonly ui: UiConfigFixture,
    private readonly options: { readonly keys?: KeyBindingSet; readonly working?: boolean } = {}
  ) {}

  layout() {
    return this.ui.source().current().layout;
  }

  async press(action: LayoutRequestAction): Promise<void> {
    const { keys = DEFAULT_KEY_BINDINGS, working = false } = this.options;

    const handlers = LAYOUT_REQUEST_KEYS.handlers(
      {
        app: new UnsuppliedFactoryApp(new FactoryPaths(this.ui.root), tuiTestConfig()),
        selected: undefined,
        firstKey: (named, scope = 'dashboard') => keys.firstKey(named, scope),
        controls: {
          notify: text => void this.notices.push(text),
          notifyError: text => {
            throw new Error(text);
          },
        },
      },
      {
        working,
        openInput: () => {
          this.inputsOpened += 1;
        },
        stop: () => {
          this.stops += 1;
        },
        layouts: this.ui.store(),
        refresh: () => {
          this.refreshes += 1;
        },
      }
    );

    await handlers[action]();
  }
}

describe('LAYOUT_REQUEST_KEYS', () => {
  it('requires a handler per action and changes no task', () => {
    expectTypeOf(LAYOUT_REQUEST_KEYS.handlers).returns.toEqualTypeOf<Record<LayoutRequestAction, KeyActionHandler>>();

    expect(LAYOUT_REQUEST_KEYS.changesTasks).toEqual({
      'ask-layout': false,
      'undo-layout': false,
      'reset-layout': false,
    });
  });
});

describe('ask-layout', () => {
  it('opens the input, or stops the agent while it works', async () => {
    const idle = new LayoutKeysScene(UiConfigFixture.create());
    const working = new LayoutKeysScene(UiConfigFixture.create(), { working: true });

    await idle.press('ask-layout');
    await working.press('ask-layout');

    expect([idle.inputsOpened, idle.stops]).toEqual([1, 0]);
    expect([working.inputsOpened, working.stops]).toEqual([0, 1]);
  });
});

describe('undo-layout', () => {
  it('restores the layout before and shows it', async () => {
    const scene = new LayoutKeysScene(UiConfigFixture.create());
    scene.ui.store().apply(SIDE_BY_SIDE);

    await scene.press('undo-layout');

    expect(scene.layout()).toEqual(DEFAULT_LAYOUT);
    expect(scene.refreshes).toBe(1);
    expect(scene.notices).toEqual(['Restored the layout before.']);
  });

  it.each([
    { name: 'the reset key', keys: DEFAULT_KEY_BINDINGS, text: 'No earlier layout. 0 restores the default.' },
    { name: 'no unbound key', keys: UNBOUND, text: 'No earlier layout.' },
  ])('fails without an earlier layout, naming $name', async ({ keys, text }) => {
    const scene = new LayoutKeysScene(UiConfigFixture.create(), { keys });

    await expect(scene.press('undo-layout')).rejects.toThrow(new FactoryError(text));
  });
});

describe('reset-layout', () => {
  it.each([
    { name: 'the undo key', keys: DEFAULT_KEY_BINDINGS, text: 'Restored the default layout (U takes it back).' },
    { name: 'no unbound key', keys: UNBOUND, text: 'Restored the default layout.' },
  ])('restores the default layout and shows it, naming $name', async ({ keys, text }) => {
    const scene = new LayoutKeysScene(UiConfigFixture.create(), { keys });
    scene.ui.store().apply(SIDE_BY_SIDE);

    await scene.press('reset-layout');

    expect(scene.layout()).toEqual(DEFAULT_LAYOUT);
    expect(scene.refreshes).toBe(1);
    expect(scene.notices).toEqual([text]);
  });

  it('says when the layout is already the default', async () => {
    const scene = new LayoutKeysScene(UiConfigFixture.create());

    await scene.press('reset-layout');

    expect(scene.notices).toEqual(['The layout is already the default.']);
  });
});

describe('a ui.yml that is not valid YAML', () => {
  it.each(['undo-layout', 'reset-layout'] as const)('stays as it is after %s', async action => {
    const ui = UiConfigFixture.create();
    ui.store().apply(SIDE_BY_SIDE);
    ui.writeUi('layout: [\n');
    const before = ui.contents();

    await expect(new LayoutKeysScene(ui).press(action)).rejects.toThrow('invalid YAML');

    expect(ui.contents()).toEqual(before);
  });
});
