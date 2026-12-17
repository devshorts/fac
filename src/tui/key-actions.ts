import path from 'node:path';

import type { CancelReport, FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { LinkOpener } from '../process/link-opener.js';
import type { Clipboard } from './clipboard.js';
import type { GateTarget } from './gate-panel/gate-panel-state.js';
import type { InputOnlyAction, KeyAction, KeyScope } from './key-bindings.js';
import type { FocusKey } from './task-view/task-view-focus.js';

import { errorMessage } from '../engine/errors.js';
import { RESUMABLE_STATUSES, resumableStages } from '../engine/resume-stage.js';
import { missingStageMessage } from '../engine/stage-lookup.js';
import { configForTask } from '../engine/task-workflow.js';
import { type QueueMove, startedError } from '../queue/task-queue.js';
import { isQueued } from '../tasks/task-state.js';
import { sessionResumeCommandLine } from '../views/task-labels.js';
import { findQueued } from '../views/task-order.js';
import { type ArmedCancel, cancelNotice } from './cancel-confirm.js';
import { draftTemplate, parseDraft } from './editor-draft.js';
import { editFile, type EditorLauncher, editText } from './editor-launch.js';
import {
  briefChoiceError,
  type ChoiceStep,
  isTextStep,
  moveChoice,
  newTaskConfirmation,
  type NewTaskStep,
  pickChoice,
  stepAfterEditor,
} from './new-task-form.js';
import { promptRoute } from './prompt-route.js';

export type LinePurpose = 'reply' | 'talk';

/** The gate approval waiting for confirm-yes or confirm-no. */
export interface PendingApproval {
  readonly taskId: string;
  readonly stage: string;
}

/** The stage highlighted in the stage picker. */
export interface PickedStage {
  readonly taskId: string;
  readonly stage: string;
}

export interface TaskGraphControls {
  /** Switches the task list between the flat list and the dependency graph. */
  toggleTaskGraph(): void;
  /** Graph: hides the tasks that wait only for this one, or shows them again. */
  toggleFold(taskId: string): void;
  /** Graph: expands everything while a task is hidden, else collapses everything. */
  toggleAllFolds(): void;
}

/** What the key handlers may do to the screen. */
export interface TuiControls extends TaskGraphControls {
  notify(text: string): void;
  notifyError(text: string): void;
  /** Empties the status row; a cancel that is armed or being checked is aborted instead, which says so there. */
  clearStatus(): void;
  askLine(purpose: LinePurpose, taskId: string): void;
  /** Moves the task list selection. */
  moveSelection(delta: -1 | 1): void;
  /** Selects a task in the list by id, e.g. to follow a task the queue keys moved. */
  select(taskId: string): void;
  /** Opens the selected task in the task view. */
  openView(): void;
  /** Task view: feeds the focus state machine. Help overlay: scrolls it. Approve prompt: scrolls the file it opened. */
  navigate(key: FocusKey): void;
  /** Turns SGR mouse reporting on or off and says which in the status row. */
  toggleMouse(): void;
  /** Closes the ? overlay. */
  closeHelp(): void;
  /** Opens the approve prompt and shows the gate's key file. */
  openApproval(pending: PendingApproval): void;
  /** Closes the approve prompt. */
  closeApproval(): void;
  toggleAll(): void;
  /** Opens the search input with the text of the active search. */
  openSearch(): void;
  /** Shows every task again and keeps the selection; does nothing with no search. */
  clearSearch(): void;
  showHelp(): void;
  /** Opens the workflow graph overlay at its first line. */
  showGraph(): void;
  /** Graph overlay: scrolls one line up (-1) or down (+1). */
  scrollGraph(delta: -1 | 1): void;
  /** Graph overlay: shows the other tab (workflow or files) from its first line. */
  switchGraphTab(): void;
  closeGraph(): void;
  /** Opens the decisions overlay on all tasks at its first row. */
  showDecisions(): void;
  /** Decisions overlay: scrolls one row up (-1) or down (+1). */
  scrollDecisions(delta: -1 | 1): void;
  /** Decisions overlay: shows the previous (-1) or next (+1) task's decisions, or all tasks, from the first row. */
  cycleDecisionsFilter(delta: -1 | 1): void;
  closeDecisions(): void;
  /** Opens the stage picker with the highlight on the last stage (the current one). */
  openStagePicker(taskId: string, stages: readonly string[]): void;
  /** Stage picker: moves the highlight one stage left (-1) or right (+1); it stops at both ends. */
  moveStageHighlight(delta: -1 | 1): void;
  closeStagePicker(): void;
  quit(): void;
  /** Moves the file action's cursor to the next task file. */
  advanceFile(): void;
  /** Moves the dashboard divider SPLIT_STEP_ROWS up (-1) or down (+1) and saves the ratio. */
  nudgeSplit(direction: -1 | 1): void;
  /** Restores the default dashboard split and saves that. */
  resetSplit(): void;
  /** Focuses the dashboard prompt of the selected task. */
  focusPrompt(): void;
  /** Returns keys to the task list; the draft stays. */
  leavePrompt(): void;
  /** Gives the gate panel the keys, pins the selection to its task and reveals the highlighted option. */
  focusGate(target: GateTarget): void;
  /** Returns the keys to the task list; the highlight stays. */
  leaveGate(): void;
  /** Gate panel: highlights the option above (-1) or below (+1), or scrolls one line. */
  stepGate(delta: -1 | 1): void;
  /** Shows or hides branch, worktree, session and resume in the detail pane. */
  toggleInternals(): void;
  /** Re-reads the selected task's changes: the detail pane's change size, and the Files tab's diff. */
  refreshChanges(): void;
  /** Files tab: selects the previous (-1) or next (+1) hunk and scrolls to it. */
  moveHunk(delta: -1 | 1): void;
  /** Files tab: shows the next lines of a diff cut at the line cap. */
  showMoreDiff(): void;
  /** Files tab: focuses the message input; says so when no changed file is selected. */
  focusFileChat(): void;
  /** Opens the new-task form at its title step. */
  openNewTask(): void;
  setNewTaskStep(step: NewTaskStep): void;
  closeNewTask(): void;
  /** Arms the cancel of a task once its notice is read and shown; another key or CANCEL_ARM_MS disarms it. */
  armCancel(armed: ArmedCancel, readNotice: () => Promise<string>): Promise<void>;
  disarmCancel(): void;
}

export interface TaskGraphDeps {
  /** The task list is in graph mode, also while a search shows it flat. */
  readonly taskGraphShown: boolean;
  /** Some task of the graph waits only for the selected one. */
  readonly selectedFoldable: boolean;
}

export interface KeyActionDeps extends TaskGraphDeps {
  readonly app: FactoryAppApi;
  readonly selected: TaskView | undefined;
  /** The file the next press of the file action opens. */
  readonly nextFile: string | undefined;
  /** Set while the approve prompt is open. */
  readonly pendingApproval: PendingApproval | undefined;
  /** Set while the stage picker is open. */
  readonly pickedStage: PickedStage | undefined;
  /** Set while the new-task form is open. */
  readonly newTaskStep: NewTaskStep | undefined;
  /** Set between the first and second cancel press. */
  readonly armedCancel: ArmedCancel | undefined;
  /** The task list shows only the tasks a search matches. */
  readonly searching: boolean;
  /** The first key of an action in `scope`, by default where the key was pressed; undefined when it has none there. */
  readonly firstKey: (action: KeyAction, scope?: KeyScope) => string | undefined;
  /** The Overview's selected artifact link; set only while Overview shows one. copy and open act on it. */
  readonly selectedLink: string | undefined;
  /** The selected task's valid gate on the dashboard, focused or not. */
  readonly gateTarget: GateTarget | undefined;
  readonly launcher: EditorLauncher;
  readonly clipboard: Clipboard;
  readonly linkOpener: LinkOpener;
  readonly controls: TuiControls;
}

export type KeyActionHandler = () => Promise<void> | void;

function requireSelected(deps: KeyActionDeps): TaskView {
  if (deps.selected === undefined) {
    throw new Error('No task selected.');
  }

  return deps.selected;
}

/** The key that ran `action`, for status text about it. */
function pressedKey(deps: KeyActionDeps, action: KeyAction): string {
  const key = deps.firstKey(action);
  if (key === undefined) {
    throw new Error(`No key is bound to ${action}`);
  }

  return key;
}

function focusGate(deps: KeyActionDeps): void {
  const { task } = requireSelected(deps);
  if (deps.gateTarget === undefined) {
    deps.controls.notify(`${task.id} has no gate questions to show.`);

    return;
  }
  deps.controls.focusGate(deps.gateTarget);
}

async function replyInEditor(deps: KeyActionDeps): Promise<void> {
  const { task } = requireSelected(deps);
  const template = draftTemplate(`Reply to ${task.id} at stage ${task.stage}. Save empty to cancel.`);
  const text = parseDraft(await editText(deps.launcher, template));
  if (text === undefined) {
    deps.controls.notify('Reply cancelled (empty).');

    return;
  }
  deps.app.reply(task.id, text, 'tui');
  deps.controls.notify(`Replied to ${task.id}.`);
}

function requireChoiceStep(deps: KeyActionDeps): ChoiceStep {
  const step = deps.newTaskStep;
  if (step === undefined || isTextStep(step)) {
    throw new Error('No choice to pick.');
  }

  return step;
}

async function editBrief(deps: KeyActionDeps, title: string): Promise<void> {
  const template = draftTemplate(`Brief for "${title}". Save empty to pick again.`);
  try {
    const text = await editText(deps.launcher, template);
    deps.controls.setNewTaskStep(stepAfterEditor(title, parseDraft(text)));
  } catch (error) {
    deps.controls.setNewTaskStep(briefChoiceError(title, errorMessage(error)));
  }
}

/** Closes the form before creating the task so a thrown error still leaves the dashboard usable. */
async function pickNewTaskChoice(deps: KeyActionDeps): Promise<void> {
  const pick = pickChoice(requireChoiceStep(deps));
  switch (pick.kind) {
    case 'step':
      deps.controls.setNewTaskStep(pick.step);

      return;
    case 'edit-brief':
      await editBrief(deps, pick.title);

      return;
    case 'submit': {
      deps.controls.closeNewTask();
      const result = deps.app.newTask(pick.input);
      deps.controls.clearSearch();
      deps.controls.select(result.task.id);
      deps.controls.notify(newTaskConfirmation(pick.input, result, deps.firstKey('pause', 'dashboard')));

      return;
    }
  }
}

function moveNewTaskChoice(deps: KeyActionDeps, delta: -1 | 1): void {
  deps.controls.setNewTaskStep(moveChoice(requireChoiceStep(deps), delta));
}

function cancelNewTask(deps: KeyActionDeps): void {
  deps.controls.closeNewTask();
  deps.controls.notify('New task cancelled.');
}

async function openSession(deps: KeyActionDeps): Promise<void> {
  if (deps.selectedLink !== undefined) {
    deps.linkOpener.open(deps.selectedLink);
    deps.controls.notify(`Opened ${deps.selectedLink}`);

    return;
  }
  const view = requireSelected(deps);
  if (view.driverAlive) {
    const copyKey = deps.firstKey('copy');
    const orCopy = copyKey === undefined ? '' : `, or press ${copyKey}`;
    deps.controls.notify(`${view.task.id} is running: pause or stop first${orCopy}.`);

    return;
  }
  const target = deps.app.resumeTarget(view.task.id);
  if (target === undefined) {
    deps.controls.notify(`${view.task.id} has no agent session yet.`);

    return;
  }
  const exitCode = await deps.launcher.handoff.run(target.argv, target.cwd);
  deps.controls.notify(`Session closed (exit ${exitCode}).`);
}

function copyResume(deps: KeyActionDeps): void {
  if (deps.selectedLink !== undefined) {
    deps.clipboard.copy(deps.selectedLink);
    deps.controls.notify(`Copied: ${deps.selectedLink}`);

    return;
  }
  const { task } = requireSelected(deps);
  const target = deps.app.resumeTarget(task.id);
  if (target === undefined) {
    deps.controls.notify(`${task.id} has no agent session yet.`);

    return;
  }
  const line = sessionResumeCommandLine(target);
  deps.clipboard.copy(line);
  deps.controls.notify(`Copied: ${line}`);
}

async function openTaskFile(deps: KeyActionDeps): Promise<void> {
  const { task } = requireSelected(deps);
  if (deps.nextFile === undefined) {
    deps.controls.notify(`${task.id} has no task files yet.`);

    return;
  }
  await editFile(deps.launcher, path.join(deps.app.paths.taskDir(task.id), deps.nextFile));
  deps.controls.advanceFile();
}

function togglePause(deps: KeyActionDeps): void {
  const { task, driverAlive } = requireSelected(deps);
  if (task.status === 'ready' && !driverAlive) {
    deps.app.resume(task.id);
    deps.controls.notify(`Started ${task.id}.`);

    return;
  }
  if (RESUMABLE_STATUSES.has(task.status)) {
    deps.app.resume(task.id);
    deps.controls.notify(`Resumed ${task.id}.`);

    return;
  }
  deps.app.pause(task.id, { source: 'tui' });
  deps.controls.notify(`Pausing ${task.id} after the current turn.`);
}

/** Why a move does nothing at the ends of the queue; undefined when the task can move. */
function atQueueEnd(move: QueueMove, input: { taskId: string; position: number; length: number }): string | undefined {
  const towardTop = move.kind === 'up' || move.kind === 'top';
  if (towardTop && input.position === 1) {
    return `${input.taskId} is already first.`;
  }
  if (!towardTop && input.position === input.length) {
    return `${input.taskId} is already last.`;
  }

  return undefined;
}

function queuePosition(app: FactoryAppApi, taskId: string): { position: number; length: number } {
  const queue = app.queue();
  const position = findQueued(queue, taskId)?.position ?? 0;

  return { position, length: queue.length };
}

/** " (press esc)" with the key that clears the search; empty when none does. */
function clearSearchHint(deps: KeyActionDeps): string {
  const key = deps.firstKey('clear-search', 'dashboard');

  return key === undefined ? '' : ` (press ${key})`;
}

/** A move by one place can pass a task the search hides, so the user would not see where the task went. */
function reorderBlockedBySearch(deps: KeyActionDeps): string {
  return `Clear the search first${clearSearchHint(deps)}: it may hide queued tasks.`;
}

/** Moves the selected queued task; the selection follows it. Does nothing during a search. */
function moveSelectedQueued(deps: KeyActionDeps, move: QueueMove): void {
  if (deps.searching) {
    deps.controls.notify(reorderBlockedBySearch(deps));

    return;
  }
  const { task } = requireSelected(deps);
  if (!isQueued(task)) {
    deps.controls.notify(startedError(task.id).message);

    return;
  }
  const end = atQueueEnd(move, { taskId: task.id, ...queuePosition(deps.app, task.id) });
  if (end !== undefined) {
    deps.controls.notify(end);

    return;
  }

  deps.app.moveQueued(task.id, move);
  deps.controls.select(task.id);
  const after = queuePosition(deps.app, task.id);
  deps.controls.notify(`Moved ${task.id} to ${after.position} of ${after.length}.`);
}

/** During a search the list stays flat, so the status row says what the key changed. */
function toggleTaskGraph(deps: KeyActionDeps): void {
  deps.controls.toggleTaskGraph();
  if (!deps.searching) {
    return;
  }
  const next = deps.taskGraphShown ? 'The flat list stays' : 'The graph shows';

  deps.controls.notify(`${next} once the search is cleared${clearSearchHint(deps)}.`);
}

/** Why the fold keys do nothing while the list is flat; undefined while the graph is on screen. */
function foldBlocked(deps: KeyActionDeps): string | undefined {
  if (!deps.taskGraphShown) {
    const key = deps.firstKey('toggle-task-graph', 'dashboard');

    return key === undefined ? 'Show the task graph first.' : `Press ${key} to show the task graph first.`;
  }

  return deps.searching ? `Clear the search first${clearSearchHint(deps)}: it shows every match.` : undefined;
}

function toggleFold(deps: KeyActionDeps): void {
  const blocked = foldBlocked(deps);
  if (blocked !== undefined) {
    deps.controls.notify(blocked);

    return;
  }
  const { task } = requireSelected(deps);
  if (!deps.selectedFoldable) {
    deps.controls.notify(`No task waits only for ${task.id}.`);

    return;
  }
  deps.controls.toggleFold(task.id);
}

function toggleAllFolds(deps: KeyActionDeps): void {
  const blocked = foldBlocked(deps);
  if (blocked !== undefined) {
    deps.controls.notify(blocked);

    return;
  }
  deps.controls.toggleAllFolds();
}

function toggleAll(deps: KeyActionDeps): void {
  if (deps.taskGraphShown && !deps.searching) {
    deps.controls.notify('The graph shows done tasks only while an open task waits for them.');

    return;
  }
  deps.controls.toggleAll();
}

function requestApproval(deps: KeyActionDeps): void {
  const { task } = requireSelected(deps);
  if (task.status !== 'awaiting_gate') {
    deps.controls.notify(`${task.id} has no gate to approve (${task.status}).`);

    return;
  }
  deps.controls.openApproval({ taskId: task.id, stage: task.stage });
}

/** Closes the prompt before approving so a thrown error still leaves the dashboard usable. */
function approvePending(deps: KeyActionDeps): void {
  const pending = deps.pendingApproval;
  if (pending === undefined) {
    throw new Error('No approval pending.');
  }
  deps.controls.closeApproval();
  deps.app.approve(pending.taskId, 'tui');
  deps.controls.notify(`Approved ${pending.stage} for ${pending.taskId}.`);
}

function cancelPending(deps: KeyActionDeps): void {
  deps.controls.closeApproval();
  deps.controls.notify('Approval cancelled.');
}

function openStagePicker(deps: KeyActionDeps): void {
  const { task } = requireSelected(deps);
  if (!RESUMABLE_STATUSES.has(task.status)) {
    const key = pressedKey(deps, 'resume-from');
    deps.controls.notify(`${task.id} is ${task.status}; ${key} resumes only a paused, blocked or failed task.`);

    return;
  }
  const stages = resumableStages(configForTask(deps.app.config, task).workflow, task);
  if (stages.length === 0) {
    deps.controls.notify(missingStageMessage(task.stage));

    return;
  }
  deps.controls.openStagePicker(task.id, stages);
}

/** Closes the picker before resuming so a thrown error still leaves the dashboard usable. */
function resumeFromPicked(deps: KeyActionDeps): void {
  const picked = deps.pickedStage;
  if (picked === undefined) {
    throw new Error('No stage picked.');
  }
  deps.controls.closeStagePicker();
  deps.app.resume(picked.taskId, { from: picked.stage });
  deps.controls.notify(`Resumed ${picked.taskId} from ${picked.stage}.`);
}

function cancelStagePick(deps: KeyActionDeps): void {
  deps.controls.closeStagePicker();
  deps.controls.notify('Cancelled.');
}

function focusPrompt(deps: KeyActionDeps): void {
  const { task } = requireSelected(deps);
  if (promptRoute(task.status) === undefined) {
    const key = pressedKey(deps, 'focus-prompt');
    deps.controls.notify(`${task.id} is ${task.status}; ${key} messages a blocked, failed, gated or running task.`);

    return;
  }
  deps.controls.focusPrompt();
}

function reportCancel(deps: KeyActionDeps, report: CancelReport): void {
  const { controls } = deps;
  const failed = report.steps.filter(step => step.outcome === 'failed');
  if (failed.length === 0) {
    controls.notify(`Cancelled ${report.taskId}.`);

    return;
  }
  const reasons = failed.map(step => `${step.step}: ${step.detail}`).join('; ');

  controls.notifyError(
    `Cancelled ${report.taskId}, but ${reasons}. Press ${pressedKey(deps, 'cancel-task')} twice to retry.`
  );
}

/** The first press arms the cancel of the selected task; the second press, with the arm still set, cancels it. */
async function cancelTask(deps: KeyActionDeps): Promise<void> {
  const armed = deps.armedCancel;
  if (armed !== undefined) {
    deps.controls.disarmCancel();
    reportCancel(deps, await deps.app.cancel(armed.taskId, { source: 'tui' }));
    deps.controls.refreshChanges();

    return;
  }
  const { task } = requireSelected(deps);
  deps.controls.notify(`Checking ${task.id}...`);

  await deps.controls.armCancel({ taskId: task.id }, async () =>
    cancelNotice(await deps.app.previewCancel(task.id), pressedKey(deps, 'cancel-task'))
  );
}

function onSelected(deps: KeyActionDeps, apply: (taskId: string) => string): KeyActionHandler {
  return () => {
    deps.controls.notify(apply(requireSelected(deps).task.id));
  };
}

/** Every action the App dispatches; the text inputs handle the rest themselves. */
export type DispatchedAction = Exclude<KeyAction, InputOnlyAction>;

const INPUT_ONLY: ReadonlySet<KeyAction> = new Set<InputOnlyAction>([
  'send-message',
  'send-file-chat',
  'send-prompt',
  'form-submit-text',
]);

export function isDispatchedAction(action: KeyAction): action is DispatchedAction {
  return !INPUT_ONLY.has(action);
}

/**
 * Whether an action can change a task or its files, itself or through the program it opens; the App lists the tasks
 * again after those. Exhaustive so a new binding has to decide.
 */
const CHANGES_TASKS: Record<DispatchedAction, boolean> = {
  up: false,
  down: false,
  'open-view': false,
  'queue-up': true,
  'queue-down': true,
  'queue-top': true,
  'queue-bottom': true,
  'split-narrow': false,
  'split-widen': false,
  'split-reset': false,
  'nav-up': false,
  'nav-down': false,
  'nav-left': false,
  'nav-right': false,
  'nav-back': false,
  'toggle-tools': false,
  'next-card': false,
  'prev-card': false,
  'show-log': false,
  'toggle-mouse': false,
  'toggle-task-graph': false,
  'toggle-fold': false,
  'toggle-all-folds': false,
  'help-close': false,
  approve: false,
  reply: false,
  'reply-editor': true,
  talk: false,
  new: false,
  open: true,
  copy: false,
  file: true,
  pause: true,
  'resume-from': false,
  stop: true,
  'cancel-task': true,
  clean: true,
  all: false,
  search: false,
  'clear-search': false,
  graph: false,
  'graph-scroll-up': false,
  'graph-scroll-down': false,
  'graph-tab': false,
  'graph-close': false,
  decisions: false,
  'decisions-up': false,
  'decisions-down': false,
  'decisions-prev': false,
  'decisions-next': false,
  'decisions-close': false,
  help: false,
  quit: false,
  'confirm-yes': true,
  'confirm-no': false,
  'stage-prev': false,
  'stage-next': false,
  'stage-resume': true,
  'stage-cancel': false,
  'focus-prompt': false,
  'leave-prompt': false,
  'focus-gate': false,
  'gate-up': false,
  'gate-down': false,
  'gate-leave': false,
  'toggle-internals': false,
  'refresh-changes': false,
  'show-more': false,
  'prev-hunk': false,
  'next-hunk': false,
  'focus-file-chat': false,
  'form-prev': false,
  'form-next': false,
  'form-pick': true,
  'form-cancel': false,
};

export function changesTasks(action: DispatchedAction): boolean {
  return CHANGES_TASKS[action];
}

/** One handler per dispatched action; exhaustive so a new binding cannot ship without behaviour. */
export function keyActionHandlers(deps: KeyActionDeps): Record<DispatchedAction, KeyActionHandler> {
  const { app, controls } = deps;

  return {
    up: () => {
      controls.moveSelection(-1);
    },
    down: () => {
      controls.moveSelection(1);
    },
    'open-view': () => {
      requireSelected(deps);
      controls.openView();
    },
    'queue-up': () => {
      moveSelectedQueued(deps, { kind: 'up' });
    },
    'queue-down': () => {
      moveSelectedQueued(deps, { kind: 'down' });
    },
    'queue-top': () => {
      moveSelectedQueued(deps, { kind: 'top' });
    },
    'queue-bottom': () => {
      moveSelectedQueued(deps, { kind: 'bottom' });
    },
    'split-narrow': () => {
      controls.nudgeSplit(-1);
    },
    'split-widen': () => {
      controls.nudgeSplit(1);
    },
    'split-reset': () => {
      controls.resetSplit();
    },
    'nav-up': () => {
      controls.navigate('up');
    },
    'nav-down': () => {
      controls.navigate('down');
    },
    'nav-left': () => {
      controls.navigate('left');
    },
    'nav-right': () => {
      controls.navigate('right');
    },
    'nav-back': () => {
      controls.clearStatus();
      controls.navigate('esc');
    },
    'toggle-tools': () => {
      controls.navigate('tab');
    },
    'next-card': () => {
      controls.navigate('next-card');
    },
    'prev-card': () => {
      controls.navigate('prev-card');
    },
    'show-log': () => {
      controls.navigate('show-log');
    },
    'toggle-mouse': () => {
      controls.toggleMouse();
    },
    'toggle-task-graph': () => {
      toggleTaskGraph(deps);
    },
    'toggle-fold': () => {
      toggleFold(deps);
    },
    'toggle-all-folds': () => {
      toggleAllFolds(deps);
    },
    'help-close': () => {
      controls.closeHelp();
    },
    approve: () => {
      requestApproval(deps);
    },
    reply: () => {
      controls.askLine('reply', requireSelected(deps).task.id);
    },
    'reply-editor': () => replyInEditor(deps),
    talk: () => {
      controls.askLine('talk', requireSelected(deps).task.id);
    },
    new: () => {
      controls.openNewTask();
    },
    open: () => openSession(deps),
    copy: () => {
      copyResume(deps);
    },
    file: () => openTaskFile(deps),
    pause: () => {
      togglePause(deps);
    },
    'resume-from': () => {
      openStagePicker(deps);
    },
    stop: onSelected(deps, id => {
      app.stop(id);

      return `Stopping ${id}.`;
    }),
    'cancel-task': () => cancelTask(deps),
    clean: onSelected(deps, id => {
      app.clean(id, { force: false });
      controls.refreshChanges();

      return `Removed the worktree of ${id}.`;
    }),
    all: () => {
      toggleAll(deps);
    },
    search: () => {
      controls.openSearch();
    },
    'clear-search': () => {
      controls.clearStatus();
      controls.clearSearch();
    },
    graph: () => {
      controls.showGraph();
    },
    'graph-scroll-up': () => {
      controls.scrollGraph(-1);
    },
    'graph-scroll-down': () => {
      controls.scrollGraph(1);
    },
    'graph-tab': () => {
      controls.switchGraphTab();
    },
    'graph-close': () => {
      controls.closeGraph();
    },
    decisions: () => {
      controls.showDecisions();
    },
    'decisions-up': () => {
      controls.scrollDecisions(-1);
    },
    'decisions-down': () => {
      controls.scrollDecisions(1);
    },
    'decisions-prev': () => {
      controls.cycleDecisionsFilter(-1);
    },
    'decisions-next': () => {
      controls.cycleDecisionsFilter(1);
    },
    'decisions-close': () => {
      controls.closeDecisions();
    },
    help: () => {
      controls.showHelp();
    },
    quit: () => {
      controls.quit();
    },
    'confirm-yes': () => {
      approvePending(deps);
    },
    'confirm-no': () => {
      cancelPending(deps);
    },
    'stage-prev': () => {
      controls.moveStageHighlight(-1);
    },
    'stage-next': () => {
      controls.moveStageHighlight(1);
    },
    'stage-resume': () => {
      resumeFromPicked(deps);
    },
    'stage-cancel': () => {
      cancelStagePick(deps);
    },
    'focus-prompt': () => {
      focusPrompt(deps);
    },
    'leave-prompt': () => {
      controls.clearStatus();
      controls.leavePrompt();
    },
    'focus-gate': () => {
      focusGate(deps);
    },
    'gate-up': () => {
      controls.stepGate(-1);
    },
    'gate-down': () => {
      controls.stepGate(1);
    },
    'gate-leave': () => {
      controls.leaveGate();
    },
    'toggle-internals': () => {
      controls.toggleInternals();
    },
    'refresh-changes': () => {
      controls.refreshChanges();
    },
    'prev-hunk': () => {
      controls.moveHunk(-1);
    },
    'next-hunk': () => {
      controls.moveHunk(1);
    },
    'show-more': () => {
      controls.showMoreDiff();
    },
    'focus-file-chat': () => {
      controls.focusFileChat();
    },
    'form-prev': () => {
      moveNewTaskChoice(deps, -1);
    },
    'form-next': () => {
      moveNewTaskChoice(deps, 1);
    },
    'form-pick': () => pickNewTaskChoice(deps),
    'form-cancel': () => {
      cancelNewTask(deps);
    },
  };
}

/** Sends a line typed after reply or talk. */
export function submitLine(
  app: FactoryAppApi,
  request: { purpose: LinePurpose; taskId: string; text: string }
): string {
  if (request.purpose === 'reply') {
    app.reply(request.taskId, request.text, 'tui');

    return `Replied to ${request.taskId}.`;
  }
  app.say(request.taskId, request.text);

  return `Sent to ${request.taskId}.`;
}

export interface StatusReporter {
  readonly notify: (text: string) => void;
  readonly notifyError: (text: string) => void;
}

/** submitLine, reporting the outcome on the status row. True when the line was sent. */
export function sendLine(
  app: FactoryAppApi,
  request: { purpose: LinePurpose; taskId: string; text: string },
  status: StatusReporter
): boolean {
  try {
    status.notify(submitLine(app, request));

    return true;
  } catch (error) {
    status.notifyError(errorMessage(error));

    return false;
  }
}
