import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { CancelReport, FactoryAppApi } from '../engine/engine-contracts.js';
import type { TaskStatus } from '../tasks/task-state.js';
import type { GateTarget } from './gate-panel/gate-panel-state.js';
import type { NewTaskStep } from './new-task-form.js';
import type { FocusKey } from './task-view/task-view-focus.js';

import { anyString, stringMatching } from '../testing/asymmetric-matchers.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { GateFixture } from '../testing/gate-fixture.js';
import { customKeys } from '../testing/key-overrides.js';
import { SavingEditorHandoff } from '../testing/saving-editor-handoff.js';
import {
  type DispatchedAction,
  type KeyActionDeps,
  keyActionHandlers,
  type PendingApproval,
  type PickedStage,
  sendLine,
  type TuiControls,
} from './key-actions.js';
import { DEFAULT_KEY_BINDINGS, type KeyBindingSet } from './key-binding-set.js';

const harnesses: DriverHarness[] = [];

function harness(): DriverHarness {
  const created = DriverHarness.create({
    workflow: { stages: [{ name: 'build', description: 'Build', persona: 'builder', gate: 'human' }] },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });

  harnesses.push(created);

  return created;
}

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

class RecordingControls implements TuiControls {
  allFoldToggles = 0;
  allToggles = 0;
  readonly approvals: PendingApproval[] = [];
  readonly armed: { taskId: string; notice: string }[] = [];
  changeRefreshes = 0;
  clearedSearches = 0;
  closedApprovals = 0;
  closedStagePickers = 0;
  decisionsClosed = 0;
  readonly decisionsFilterSteps: number[] = [];
  decisionsOpened = 0;
  readonly decisionsScrolls: number[] = [];
  diffExtensions = 0;
  disarms = 0;
  readonly errors: string[] = [];
  fileChatFocuses = 0;
  readonly foldToggles: string[] = [];
  formsClosed = 0;
  formsOpened = 0;
  readonly formSteps: NewTaskStep[] = [];
  readonly gateFocuses: GateTarget[] = [];
  gateLeaves = 0;
  readonly gateSteps: (-1 | 1)[] = [];
  graphClosed = 0;
  graphOpened = 0;
  readonly graphScrolls: number[] = [];
  graphTabSwitches = 0;
  helpCloses = 0;
  readonly highlightMoves: number[] = [];
  readonly hunkMoves: (-1 | 1)[] = [];
  internalsToggles = 0;
  mouseToggles = 0;
  readonly navigated: FocusKey[] = [];
  readonly notices: string[] = [];
  promptFocuses = 0;
  promptLeaves = 0;
  readonly selected: string[] = [];

  readonly splitNudges: (-1 | 1)[] = [];

  splitResets = 0;
  readonly stagePickers: Array<{ taskId: string; stages: readonly string[] }> = [];
  statusClears = 0;
  taskGraphToggles = 0;

  readonly advanceFile = (): void => undefined;

  async armCancel(armed: { taskId: string }, readNotice: () => Promise<string>): Promise<void> {
    this.armed.push({ taskId: armed.taskId, notice: await readNotice() });
  }

  readonly askLine = (): void => undefined;

  clearSearch(): void {
    this.clearedSearches += 1;
  }

  clearStatus(): void {
    this.statusClears += 1;
  }

  closeApproval(): void {
    this.closedApprovals += 1;
  }

  closeDecisions(): void {
    this.decisionsClosed += 1;
  }

  closeGraph(): void {
    this.graphClosed += 1;
  }

  closeHelp(): void {
    this.helpCloses += 1;
  }

  closeNewTask(): void {
    this.formsClosed += 1;
  }

  closeStagePicker(): void {
    this.closedStagePickers += 1;
  }

  cycleDecisionsFilter(delta: -1 | 1): void {
    this.decisionsFilterSteps.push(delta);
  }

  disarmCancel(): void {
    this.disarms += 1;
  }

  focusFileChat(): void {
    this.fileChatFocuses += 1;
  }

  focusGate(target: GateTarget): void {
    this.gateFocuses.push(target);
  }

  focusPrompt(): void {
    this.promptFocuses += 1;
  }

  leaveGate(): void {
    this.gateLeaves += 1;
  }

  leavePrompt(): void {
    this.promptLeaves += 1;
  }

  moveHunk(delta: -1 | 1): void {
    this.hunkMoves.push(delta);
  }

  readonly moveSelection = (): void => undefined;

  moveStageHighlight(delta: -1 | 1): void {
    this.highlightMoves.push(delta);
  }

  navigate(key: FocusKey): void {
    this.navigated.push(key);
  }

  notify(text: string): void {
    this.notices.push(text);
  }

  notifyError(text: string): void {
    this.errors.push(text);
  }

  nudgeSplit(direction: -1 | 1): void {
    this.splitNudges.push(direction);
  }

  openApproval(pending: PendingApproval): void {
    this.approvals.push(pending);
  }

  openNewTask(): void {
    this.formsOpened += 1;
  }

  readonly openSearch = (): void => undefined;

  openStagePicker(taskId: string, stages: readonly string[]): void {
    this.stagePickers.push({ taskId, stages });
  }

  readonly openView = (): void => undefined;

  readonly quit = (): void => undefined;

  refreshChanges(): void {
    this.changeRefreshes += 1;
  }

  resetSplit(): void {
    this.splitResets += 1;
  }

  scrollDecisions(delta: -1 | 1): void {
    this.decisionsScrolls.push(delta);
  }

  scrollGraph(delta: -1 | 1): void {
    this.graphScrolls.push(delta);
  }

  select(taskId: string): void {
    this.selected.push(taskId);
  }

  setNewTaskStep(step: NewTaskStep): void {
    this.formSteps.push(step);
  }

  showDecisions(): void {
    this.decisionsOpened += 1;
  }

  showGraph(): void {
    this.graphOpened += 1;
  }

  readonly showHelp = (): void => undefined;

  showMoreDiff(): void {
    this.diffExtensions += 1;
  }

  stepGate(delta: -1 | 1): void {
    this.gateSteps.push(delta);
  }

  switchGraphTab(): void {
    this.graphTabSwitches += 1;
  }

  toggleAll(): void {
    this.allToggles += 1;
  }

  toggleAllFolds(): void {
    this.allFoldToggles += 1;
  }

  toggleFold(taskId: string): void {
    this.foldToggles.push(taskId);
  }

  toggleInternals(): void {
    this.internalsToggles += 1;
  }

  toggleMouse(): void {
    this.mouseToggles += 1;
  }

  toggleTaskGraph(): void {
    this.taskGraphToggles += 1;
  }
}

interface Pressed {
  readonly controls: RecordingControls;
  readonly copied: string[];
  readonly opened: string[];
}

function dashboardKeys(keys: KeyBindingSet): KeyActionDeps['firstKey'] {
  return (action, scope = 'dashboard') => keys.firstKey(action, scope);
}

async function press(
  h: DriverHarness,
  request: { taskId?: string; action: DispatchedAction; deps?: Partial<KeyActionDeps> }
): Promise<Pressed> {
  const pressed: Pressed = { controls: new RecordingControls(), copied: [], opened: [] };

  const handlers = keyActionHandlers({
    app: h.app,
    selected: request.taskId === undefined ? undefined : h.app.getTask(request.taskId),
    nextFile: undefined,
    pendingApproval: undefined,
    pickedStage: undefined,
    newTaskStep: undefined,
    armedCancel: undefined,
    searching: false,
    taskGraphShown: false,
    selectedFoldable: false,
    selectedLink: undefined,
    gateTarget: undefined,
    firstKey: dashboardKeys(DEFAULT_KEY_BINDINGS),
    launcher: { editor: 'true', handoff: { run: () => Promise.resolve(0) } },
    clipboard: { copy: text => void pressed.copied.push(text) },
    linkOpener: { open: url => void pressed.opened.push(url) },
    controls: pressed.controls,
    ...request.deps,
  });

  await handlers[request.action]();

  return pressed;
}

async function pressPause(h: DriverHarness, taskId: string): Promise<string[]> {
  return (await press(h, { taskId, action: 'pause' })).controls.notices;
}

function taskWithStatus(h: DriverHarness, status: TaskStatus): string {
  const task = h.newTask(`A ${status} task`);
  h.store.save({ ...task, status });

  return task.id;
}

function inboxTypes(h: DriverHarness, taskId: string): string[] {
  return h.store.readInbox(taskId, 0).events.map(event => event.type);
}

describe('reorder keys during a search', () => {
  it.each(['queue-up', 'queue-down', 'queue-top', 'queue-bottom'] as const)(
    '%s only says to clear the search when no key does it',
    async action => {
      const h = harness();
      const firstKey = dashboardKeys(customKeys({ dashboard: { 'clear-search': [] } }));

      const { controls } = await press(h, { action, deps: { searching: true, firstKey } });

      expect(controls.notices).toEqual(['Clear the search first: it may hide queued tasks.']);
      expect(controls.selected).toEqual([]);
    }
  );
});

describe('task graph keys', () => {
  it.each([
    { name: 'says nothing without a search', deps: {}, notices: [] },
    {
      name: 'says when the graph shows',
      deps: { searching: true },
      notices: ['The graph shows once the search is cleared (press esc).'],
    },
    {
      name: 'says that the flat list stays',
      deps: { searching: true, taskGraphShown: true },
      notices: ['The flat list stays once the search is cleared (press esc).'],
    },
    {
      name: 'names no key when none clears the search',
      deps: { searching: true, firstKey: dashboardKeys(customKeys({ dashboard: { 'clear-search': [] } })) },
      notices: ['The graph shows once the search is cleared.'],
    },
  ])('v switches the list and $name', async ({ deps, notices }) => {
    const { controls } = await press(harness(), { action: 'toggle-task-graph', deps });

    expect(controls.taskGraphToggles).toBe(1);
    expect(controls.notices).toEqual(notices);
  });

  it('A leaves the done tasks to the graph and says which ones it shows', async () => {
    const { controls } = await press(harness(), { action: 'all', deps: { taskGraphShown: true } });

    expect(controls.allToggles).toBe(0);
    expect(controls.notices).toEqual(['The graph shows done tasks only while an open task waits for them.']);
  });

  it.each([{}, { taskGraphShown: true, searching: true }])('A shows or hides done tasks with %j', async deps => {
    const { controls } = await press(harness(), { action: 'all', deps });

    expect(controls.allToggles).toBe(1);
    expect(controls.notices).toEqual([]);
  });
});

describe('fold keys', () => {
  const noKey = (action: 'clear-search' | 'toggle-task-graph') =>
    dashboardKeys(customKeys({ dashboard: { [action]: [] } }));

  it('space folds at the selected task and z folds every task', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'ready');
    const deps = { taskGraphShown: true, selectedFoldable: true };

    const one = await press(h, { taskId, action: 'toggle-fold', deps });
    const all = await press(h, { taskId, action: 'toggle-all-folds', deps });

    expect(one.controls.foldToggles).toEqual([taskId]);
    expect(all.controls.allFoldToggles).toBe(1);
    expect([...one.controls.notices, ...all.controls.notices]).toEqual([]);
  });

  describe.each(['toggle-fold', 'toggle-all-folds'] as const)('%s', action => {
    it.each([
      { name: 'in the flat list', deps: {}, notice: 'Press v to show the task graph first.' },
      {
        name: 'in the flat list during a search',
        deps: { searching: true },
        notice: 'Press v to show the task graph first.',
      },
      {
        name: 'in the flat list with no key for the graph',
        deps: { firstKey: noKey('toggle-task-graph') },
        notice: 'Show the task graph first.',
      },
      {
        name: 'during a search',
        deps: { taskGraphShown: true, searching: true },
        notice: 'Clear the search first (press esc): it shows every match.',
      },
      {
        name: 'during a search with no key to clear it',
        deps: { taskGraphShown: true, searching: true, firstKey: noKey('clear-search') },
        notice: 'Clear the search first: it shows every match.',
      },
    ])('only says what to do first $name', async ({ deps, notice }) => {
      const h = harness();

      const { controls } = await press(h, {
        taskId: taskWithStatus(h, 'ready'),
        action,
        deps: { selectedFoldable: true, ...deps },
      });

      expect(controls.notices).toEqual([notice]);
      expect(controls.foldToggles).toEqual([]);
      expect(controls.allFoldToggles).toBe(0);
    });
  });

  it('space says when no task waits only for the selected one', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'ready');

    const { controls } = await press(h, { taskId, action: 'toggle-fold', deps: { taskGraphShown: true } });

    expect(controls.notices).toEqual([`No task waits only for ${taskId}.`]);
    expect(controls.foldToggles).toEqual([]);
  });
});

describe('dashboard pane keys', () => {
  it.each<TaskStatus>(['blocked', 'failed', 'awaiting_gate', 'running'])(
    'm focuses the prompt of a %s task',
    async status => {
      const h = harness();
      const taskId = taskWithStatus(h, status);

      const { controls } = await press(h, { taskId, action: 'focus-prompt' });

      expect(controls.promptFocuses).toBe(1);
      expect(controls.notices).toEqual([]);
    }
  );

  it('m says why there is nothing to message on a paused task', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'paused');

    const { controls } = await press(h, { taskId, action: 'focus-prompt' });

    expect(controls.promptFocuses).toBe(0);
    expect(controls.notices).toEqual([`${taskId} is paused; m messages a blocked, failed, gated or running task.`]);
  });

  it('esc leaves the prompt, i toggles internals and u refreshes the change size', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'running');

    const left = await press(h, { taskId, action: 'leave-prompt' });
    const toggled = await press(h, { taskId, action: 'toggle-internals' });
    const refreshed = await press(h, { taskId, action: 'refresh-changes' });

    expect(left.controls.promptLeaves).toBe(1);
    expect(toggled.controls.internalsToggles).toBe(1);
    expect(refreshed.controls.changeRefreshes).toBe(1);
  });

  it('gives the gate the keys, moves in it and leaves it', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'awaiting_gate');
    const gateTarget = { taskId, gate: GateFixture.validGate() };

    const focused = await press(h, { taskId, action: 'focus-gate', deps: { gateTarget } });
    const down = await press(h, { taskId, action: 'gate-down', deps: { gateTarget } });
    const up = await press(h, { taskId, action: 'gate-up', deps: { gateTarget } });
    const left = await press(h, { taskId, action: 'gate-leave', deps: { gateTarget } });

    expect(focused.controls.gateFocuses).toEqual([gateTarget]);
    expect(focused.controls.notices).toEqual([]);
    expect(down.controls.gateSteps).toEqual([1]);
    expect(up.controls.gateSteps).toEqual([-1]);
    expect(left.controls.gateLeaves).toBe(1);
  });

  it('says when there is nothing to focus', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'running');

    const { controls } = await press(h, { taskId, action: 'focus-gate' });

    expect(controls.gateFocuses).toEqual([]);
    expect(controls.notices).toEqual([`${taskId} has no gate questions to show.`]);
  });
});

describe('status text that names a key', () => {
  it('names the first remapped key', async () => {
    const h = harness();
    const paused = taskWithStatus(h, 'paused');
    const ready = taskWithStatus(h, 'ready');

    const firstKey = dashboardKeys(
      customKeys({ dashboard: { 'focus-prompt': ['ctrl+o', 'O'], 'resume-from': ['z'] } })
    );

    const message = await press(h, { taskId: paused, action: 'focus-prompt', deps: { firstKey } });
    const resume = await press(h, { taskId: ready, action: 'resume-from', deps: { firstKey } });

    expect(message.controls.notices).toEqual([
      `${paused} is paused; ctrl+o messages a blocked, failed, gated or running task.`,
    ]);

    expect(resume.controls.notices).toEqual([`${ready} is ready; z resumes only a paused, blocked or failed task.`]);
  });

  it.each([
    { name: 'the default copy key', keys: DEFAULT_KEY_BINDINGS, ending: 'pause or stop first, or press c.' },
    {
      name: 'a remapped copy key',
      keys: customKeys({ dashboard: { copy: ['y'] } }),
      ending: 'pause or stop first, or press y.',
    },
    { name: 'no copy key', keys: customKeys({ dashboard: { copy: [] } }), ending: 'pause or stop first.' },
  ])('refuses to open a running task and names $name', async ({ keys, ending }) => {
    const h = harness();
    const taskId = taskWithStatus(h, 'running');
    const deps = { selected: { ...h.app.getTask(taskId), driverAlive: true }, firstKey: dashboardKeys(keys) };

    const { controls } = await press(h, { taskId, action: 'open', deps });

    expect(controls.notices).toEqual([`${taskId} is running: ${ending}`]);
  });
});

describe('Files tab keys', () => {
  it('[ and ] move between hunks, e shows more and m opens the message input', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'running');

    const previous = await press(h, { taskId, action: 'prev-hunk' });
    const next = await press(h, { taskId, action: 'next-hunk' });
    const more = await press(h, { taskId, action: 'show-more' });
    const ask = await press(h, { taskId, action: 'focus-file-chat' });

    expect(previous.controls.hunkMoves).toEqual([-1]);
    expect(next.controls.hunkMoves).toEqual([1]);
    expect(more.controls.diffExtensions).toBe(1);
    expect(ask.controls.fileChatFocuses).toBe(1);
  });
});

describe('p key', () => {
  it.each<TaskStatus>(['paused', 'blocked', 'failed'])('resumes a %s task', async status => {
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

describe('a key', () => {
  it('opens the y/n prompt for a task at a gate and sends nothing yet', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'awaiting_gate');

    const { controls } = await press(h, { taskId, action: 'approve' });

    expect(controls.approvals).toEqual([{ taskId, stage: 'build' }]);
    expect(inboxTypes(h, taskId)).toEqual([]);
  });

  it('says there is no gate for a task that is not at one', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'paused');

    const { controls } = await press(h, { taskId, action: 'approve' });

    expect(controls.approvals).toEqual([]);
    expect(controls.notices).toEqual([`${taskId} has no gate to approve (paused).`]);
  });
});

describe('x key', () => {
  it('arms the cancel with what it would remove and changes nothing', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'paused');

    const { controls } = await press(h, { taskId, action: 'cancel-task' });

    expect(controls.armed).toEqual([
      {
        taskId,
        notice: stringMatching(new RegExp(`^Press x again to cancel ${taskId} \\(removes worktree, branch`)),
      },
    ]);

    expect(h.task(taskId).status).toBe('paused');
    expect(inboxTypes(h, taskId)).toEqual([]);
  });

  it('says it is checking the task while the preview runs', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'paused');

    const { controls } = await press(h, { taskId, action: 'cancel-task' });

    expect(controls.notices).toEqual([`Checking ${taskId}...`]);
  });

  it('cancels the armed task and disarms', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'paused');

    const { controls } = await press(h, { taskId, action: 'cancel-task', deps: { armedCancel: { taskId } } });

    expect(controls.disarms).toBe(1);
    expect(h.task(taskId).status).toBe('cancelled');
    expect(controls.notices).toEqual([`Cancelled ${taskId}.`]);
  });

  it('reports a step that failed as an error with the retry key', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'paused');

    const report: CancelReport = {
      taskId,
      steps: [{ step: 'pull-request', outcome: 'failed', detail: 'gh pr close 7 failed: offline' }],
      failed: true,
    };

    const app: FactoryAppApi = Object.assign(Object.create(h.app) as FactoryAppApi, {
      cancel: () => Promise.resolve(report),
    });

    const { controls } = await press(h, { taskId, action: 'cancel-task', deps: { app, armedCancel: { taskId } } });

    expect(controls.notices).toEqual([]);

    expect(controls.errors).toEqual([
      `Cancelled ${taskId}, but pull-request: gh pr close 7 failed: offline. Press x twice to retry.`,
    ]);
  });

  it('names a remapped cancel key in the notice and in the retry text', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'paused');
    const firstKey = dashboardKeys(customKeys({ dashboard: { 'cancel-task': ['ctrl+x'] } }));

    const report: CancelReport = {
      taskId,
      steps: [{ step: 'branch', outcome: 'failed', detail: 'locked' }],
      failed: true,
    };

    const app: FactoryAppApi = Object.assign(Object.create(h.app) as FactoryAppApi, {
      cancel: () => Promise.resolve(report),
    });

    const first = await press(h, { taskId, action: 'cancel-task', deps: { firstKey } });
    const second = await press(h, { taskId, action: 'cancel-task', deps: { app, firstKey, armedCancel: { taskId } } });

    expect(first.controls.armed[0]?.notice).toMatch(/^Press ctrl\+x again to cancel/);
    expect(second.controls.errors).toEqual([`Cancelled ${taskId}, but branch: locked. Press ctrl+x twice to retry.`]);
  });

  it('reports a done task instead of arming', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'done');

    await expect(press(h, { taskId, action: 'cancel-task' })).rejects.toThrow(`Cannot cancel ${taskId}: it is done.`);
  });
});

describe('graph keys', () => {
  it('g opens the graph, up/down scroll it and esc closes it', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'ready');

    const opened = await press(h, { taskId, action: 'graph' });
    const up = await press(h, { taskId, action: 'graph-scroll-up' });
    const down = await press(h, { taskId, action: 'graph-scroll-down' });
    const closed = await press(h, { taskId, action: 'graph-close' });

    expect(opened.controls.graphOpened).toBe(1);
    expect([...up.controls.graphScrolls, ...down.controls.graphScrolls]).toEqual([-1, 1]);
    expect(closed.controls.graphClosed).toBe(1);
  });

  it('left/right switches the graph tab', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'ready');

    const switched = await press(h, { taskId, action: 'graph-tab' });

    expect(switched.controls.graphTabSwitches).toBe(1);
  });
});

describe('decisions keys', () => {
  it('open, scroll, filter and close the decisions without a selected task', async () => {
    const h = harness();

    const opened = await press(h, { action: 'decisions' });
    const up = await press(h, { action: 'decisions-up' });
    const down = await press(h, { action: 'decisions-down' });
    const prev = await press(h, { action: 'decisions-prev' });
    const next = await press(h, { action: 'decisions-next' });
    const closed = await press(h, { action: 'decisions-close' });

    expect(opened.controls.decisionsOpened).toBe(1);
    expect([...up.controls.decisionsScrolls, ...down.controls.decisionsScrolls]).toEqual([-1, 1]);
    expect([...prev.controls.decisionsFilterSteps, ...next.controls.decisionsFilterSteps]).toEqual([-1, 1]);
    expect(closed.controls.decisionsClosed).toBe(1);
  });
});

describe('approve prompt', () => {
  it('y approves the pending task once and closes the prompt', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'awaiting_gate');

    const { controls } = await press(h, {
      taskId,
      action: 'confirm-yes',
      deps: { pendingApproval: { taskId, stage: 'build' } },
    });

    expect(inboxTypes(h, taskId)).toEqual(['approve']);
    expect(controls.closedApprovals).toBe(1);
    expect(controls.notices).toEqual([`Approved build for ${taskId}.`]);
  });

  it('n cancels without writing to the inbox', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'awaiting_gate');

    const { controls } = await press(h, {
      taskId,
      action: 'confirm-no',
      deps: { pendingApproval: { taskId, stage: 'build' } },
    });

    expect(inboxTypes(h, taskId)).toEqual([]);
    expect(controls.closedApprovals).toBe(1);
    expect(controls.notices).toEqual(['Approval cancelled.']);
  });
});

describe('b key', () => {
  it('opens the stage picker for a blocked task with the stages it can go back to', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'blocked');

    const { controls } = await press(h, { taskId, action: 'resume-from' });

    expect(controls.stagePickers).toEqual([{ taskId, stages: ['build'] }]);
    expect(inboxTypes(h, taskId)).toEqual([]);
  });

  it('only notifies for a task that is not paused, blocked or failed', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'ready');

    const { controls } = await press(h, { taskId, action: 'resume-from' });

    expect(controls.stagePickers).toEqual([]);
    expect(controls.notices).toEqual([`${taskId} is ready; b resumes only a paused, blocked or failed task.`]);
  });

  it('refuses a task whose stage is not in the workflow', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'blocked');
    h.store.save({ ...h.task(taskId), stage: 'ghost' });

    const { controls } = await press(h, { taskId, action: 'resume-from' });

    expect(controls.stagePickers).toEqual([]);
    expect(controls.notices).toEqual(['Stage "ghost" is not in the workflow; check .factory/factory.yaml']);
  });
});

describe('stage picker', () => {
  function picked(taskId: string): { pickedStage: PickedStage } {
    return { pickedStage: { taskId, stage: 'build' } };
  }

  it('left and right move the highlight', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'blocked');

    const left = await press(h, { taskId, action: 'stage-prev', deps: picked(taskId) });
    const right = await press(h, { taskId, action: 'stage-next', deps: picked(taskId) });

    expect([...left.controls.highlightMoves, ...right.controls.highlightMoves]).toEqual([-1, 1]);
  });

  it('enter closes the picker and resumes from the highlighted stage', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'blocked');

    const { controls } = await press(h, { taskId, action: 'stage-resume', deps: picked(taskId) });

    expect(controls.closedStagePickers).toBe(1);
    expect(h.store.readInbox(taskId, 0).events).toEqual([{ type: 'resume', from: 'build', at: anyString() }]);
    expect(controls.notices).toEqual([`Resumed ${taskId} from build.`]);
  });

  it('esc closes the picker without writing to the inbox', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'blocked');

    const { controls } = await press(h, { taskId, action: 'stage-cancel', deps: picked(taskId) });

    expect(controls.closedStagePickers).toBe(1);
    expect(inboxTypes(h, taskId)).toEqual([]);
    expect(controls.notices).toEqual(['Cancelled.']);
  });
});

describe('new-task form', () => {
  const startStep: NewTaskStep = {
    kind: 'start',
    title: 'Add CSV',
    brief: 'Reports need CSV.',
    size: 'small',
    cursor: 1,
  };

  it('n opens the form', async () => {
    const h = harness();

    const { controls } = await press(h, { action: 'new' });

    expect(controls.formsOpened).toBe(1);
  });

  it('form-pick at the start step clears the search, so the new task shows', async () => {
    const h = harness();

    const { controls } = await press(h, { action: 'form-pick', deps: { newTaskStep: startStep, searching: true } });

    expect(controls.clearedSearches).toBe(1);
  });

  it('form-pick at the start step creates a held task with the brief and selects it', async () => {
    const h = harness();

    const { controls } = await press(h, { action: 'form-pick', deps: { newTaskStep: startStep } });

    const [created] = h.app.listTasks();

    expect(created?.task).toMatchObject({
      title: 'Add CSV',
      status: 'ready',
      hold: { source: 'tui' },
      size: { value: 'small' },
    });

    const taskId = created?.task.id ?? '';
    expect(fs.readFileSync(path.join(h.app.paths.taskDir(taskId), 'brief.md'), 'utf8')).toContain('Reports need CSV.');
    expect(controls.formsClosed).toBe(1);
    expect(controls.selected).toEqual([taskId]);
    expect(controls.notices).toEqual([`Created ${taskId}, size small; held: press p to start it.`]);
  });

  it('form-cancel closes the form and creates nothing', async () => {
    const h = harness();

    const { controls } = await press(h, { action: 'form-cancel', deps: { newTaskStep: startStep } });

    expect(h.app.listTasks()).toEqual([]);
    expect(controls.formsClosed).toBe(1);
    expect(controls.notices).toEqual(['New task cancelled.']);
  });

  it('form-next and form-prev move the choice', async () => {
    const h = harness();
    const step: NewTaskStep = { kind: 'size', title: 'Add CSV', brief: '', cursor: 1 };

    const next = await press(h, { action: 'form-next', deps: { newTaskStep: step } });
    const prev = await press(h, { action: 'form-prev', deps: { newTaskStep: step } });

    expect([...next.controls.formSteps, ...prev.controls.formSteps]).toEqual([
      { ...step, cursor: 2 },
      { ...step, cursor: 0 },
    ]);
  });

  it('form-pick on the $EDITOR brief keeps the saved text without fac comments', async () => {
    const h = harness();
    const step: NewTaskStep = { kind: 'brief-choice', title: 'Add CSV', cursor: 1 };
    const handoff = new SavingEditorHandoff('Long brief\n<!-- fac: x -->\n');

    const { controls } = await press(h, {
      action: 'form-pick',
      deps: { newTaskStep: step, launcher: { editor: 'vi', handoff } },
    });

    expect(controls.formSteps).toEqual([{ kind: 'size', title: 'Add CSV', brief: 'Long brief', cursor: 0 }]);
  });

  it('form-pick with no choice step throws', async () => {
    const h = harness();

    await expect(press(h, { action: 'form-pick' })).rejects.toThrow('No choice to pick.');
  });
});

describe('c and o with a selected link', () => {
  const link = 'https://claude.ai/artifact/abc';

  it('c copies the link', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'paused');

    const { copied, controls } = await press(h, { taskId, action: 'copy', deps: { selectedLink: link } });

    expect(copied).toEqual([link]);
    expect(controls.notices).toEqual([`Copied: ${link}`]);
  });

  it('o opens the link', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'paused');

    const { opened, controls } = await press(h, { taskId, action: 'open', deps: { selectedLink: link } });

    expect(opened).toEqual([link]);
    expect(controls.notices).toEqual([`Opened ${link}`]);
  });
});

describe('navigation keys', () => {
  it.each([
    { action: 'nav-up', expected: 'up' },
    { action: 'nav-down', expected: 'down' },
    { action: 'nav-left', expected: 'left' },
    { action: 'nav-right', expected: 'right' },
    { action: 'nav-back', expected: 'esc' },
    { action: 'toggle-tools', expected: 'tab' },
    { action: 'next-card', expected: 'next-card' },
    { action: 'prev-card', expected: 'prev-card' },
    { action: 'show-log', expected: 'show-log' },
  ] as const)('$action feeds $expected to the focus state machine', async ({ action, expected }) => {
    const h = harness();
    const taskId = taskWithStatus(h, 'running');

    const { controls } = await press(h, { taskId, action });

    expect(controls.navigated).toEqual([expected]);
  });

  it.each(['clear-search', 'nav-back', 'leave-prompt'] as const)('$0 clears the status', async action => {
    const h = harness();
    const taskId = taskWithStatus(h, 'running');

    const { controls } = await press(h, { taskId, action });

    expect(controls.statusClears).toBe(1);
  });

  it('M toggles mouse mode and any key closes the help', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'running');

    const mouse = await press(h, { taskId, action: 'toggle-mouse' });
    const help = await press(h, { taskId, action: 'help-close' });

    expect(mouse.controls.mouseToggles).toBe(1);
    expect(help.controls.helpCloses).toBe(1);
  });
});

describe('split keys', () => {
  it('< and > nudge the divider and = resets it', async () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'running');

    const narrow = await press(h, { taskId, action: 'split-narrow' });
    const widen = await press(h, { taskId, action: 'split-widen' });
    const reset = await press(h, { taskId, action: 'split-reset' });

    expect(narrow.controls.splitNudges).toEqual([-1]);
    expect(widen.controls.splitNudges).toEqual([1]);
    expect(reset.controls.splitResets).toBe(1);
  });
});

describe('sendLine', () => {
  function recorder() {
    const notices: string[] = [];
    const errors: string[] = [];

    return {
      notices,
      errors,
      status: { notify: (text: string) => notices.push(text), notifyError: (text: string) => errors.push(text) },
    };
  }

  it('sends the line, reports it and returns true', () => {
    const h = harness();
    const taskId = taskWithStatus(h, 'awaiting_gate');
    const { notices, errors, status } = recorder();

    const sent = sendLine(h.app, { purpose: 'reply', taskId, text: 'Keep it small.' }, status);

    expect(sent).toBe(true);
    expect(notices).toEqual([`Replied to ${taskId}.`]);
    expect(errors).toEqual([]);
    expect(inboxTypes(h, taskId)).toContain('reply');
  });

  it('reports the error and returns false when the send fails', () => {
    const h = harness();
    const { notices, errors, status } = recorder();

    const sent = sendLine(h.app, { purpose: 'talk', taskId: 'T-999', text: 'hello' }, status);

    expect(sent).toBe(false);
    expect(notices).toEqual([]);
    expect(errors).toHaveLength(1);
  });
});
