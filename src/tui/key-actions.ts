import path from 'node:path';

import type { CancelReport, FactoryAppApi } from '../engine/engine-contracts.js';
import type { LinkOpener } from '../process/link-opener.js';
import type { GateAnswers } from '../tasks/gate-questions.js';
import type { Clipboard } from './clipboard.js';
import type { GateBoardsControl } from './gate-boards/gate-boards-keys.js';
import type { FeatureDeps, KeyActionHandler, StatusReporter } from './key-feature.js';
import type { LayoutKeysControl } from './layout-request/layout-request-keys.js';
import type { StagePickerControl } from './stage-picker/use-stage-picker.js';
import type { FocusKey } from './task-view/task-view-focus.js';

import { errorMessage } from '../engine/errors.js';
import { type QueueMove, startedError } from '../queue/task-queue.js';
import { isQueued } from '../tasks/task-state.js';
import { sentMessage } from '../views/sent-message.js';
import { sessionResumeCommandLine } from '../views/task-labels.js';
import { findQueued } from '../views/task-order.js';
import { type ArmedCancel, cancelNotice } from './cancel-confirm.js';
import { draftTemplate, parseDraft } from './editor-draft.js';
import { editFile, type EditorLauncher, editText } from './editor-launch.js';
import {
  type AnsweredCount,
  answeredCount,
  gateAnswers,
  type GatePanelState,
  type GateTarget,
} from './gate-panel/gate-panel-state.js';
import { type CoreAction, type InputOnlyAction, KEY_FEATURES, type KeyAction } from './key-bindings.js';
import { assertDistinctActions, pressedKey, requireSelected } from './key-feature.js';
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
import { pauseKeyEffect } from './pause-key.js';
import { promptRoute, sentText } from './prompt-route.js';

type LinePurpose = 'reply' | 'talk';

/** The gate approval waiting for confirm-yes or confirm-no. */
export interface PendingApproval {
  readonly kind: 'approve';
  readonly taskId: string;
  readonly stage: string;
}

/** The proposed split whose tasks are created on confirm-yes. */
export interface PendingSplit {
  readonly kind: 'split';
  readonly taskId: string;
  readonly stage: string;
}

/** The answers waiting for confirm-yes or confirm-no. */
export interface PendingAnswers extends AnsweredCount {
  readonly kind: 'answer';
  readonly taskId: string;
  readonly answers: GateAnswers;
}

export type PendingConfirm = PendingAnswers | PendingApproval | PendingSplit;

export interface ChangeTreeControls {
  /** Files tab: collapses the folder, or expands it. */
  toggleFolder(path: string): void;
}

export interface TaskGraphControls {
  /** Switches the task list between the flat list and the dependency graph. */
  toggleTaskGraph(): void;
  /** Graph: hides the tasks under this one, or shows them again. */
  toggleFold(taskId: string): void;
  /** Graph: expands everything while a task is hidden, else collapses everything. */
  toggleAllFolds(): void;
}

/** What the key handlers may do to the screen. */
export interface TuiControls extends ChangeTreeControls, TaskGraphControls {
  notify(text: string): void;
  notifyError(text: string): void;
  /** Empties the status row; a cancel that is armed or being checked is aborted instead, which says so there. */
  clearStatus(): void;
  /** Opens the one-line gate reply. */
  askReply(taskId: string): void;
  /** Task view: shows the Chat tab with its input focused. */
  focusChat(): void;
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
  /** Switches the text inputs between vim and plain typing for this session and says which in the status row. */
  toggleEditMode(): void;
  /** Closes the ? overlay. */
  closeHelp(): void;
  /** Opens the approve prompt and shows the gate's key file. */
  openApproval(pending: PendingApproval | PendingSplit): void;
  /** Asks on the status row and leaves the screen as it is. */
  openConfirm(pending: PendingConfirm): void;
  /** Closes the prompt either of the two opened. */
  closeConfirm(): void;
  toggleAll(): void;
  /** Opens the search input of the task list, or of the Files tab while it shows, with the text of the active search. */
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
  quit(): void;
  /** Moves the file action's cursor to the next task file. */
  advanceFile(): void;
  /** Moves the dashboard divider one step up or left (-1), or down or right (+1), and saves the ratio. */
  nudgeSplit(direction: -1 | 1): void;
  /** Restores the default dashboard split and saves that. */
  resetSplit(): void;
  /** Focuses the prompt of the selected task, in the detail pane or the gate tab. */
  focusPrompt(): void;
  /** Returns keys to the task list; the draft stays. */
  leavePrompt(): void;
  /** Gives the gate panel the keys, pins the selection to its task and reveals the highlighted option. */
  focusGate(target: GateTarget): void;
  /** Returns the keys to the task list; the highlight stays. */
  leaveGate(): void;
  /** Gate panel: highlights the option above (-1) or below (+1), or scrolls one line. */
  stepGate(delta: -1 | 1): void;
  /** Picks the highlighted option or opens its text input; only reveals an option whose label is out of view. */
  pickGateOption(): void;
  /** Ends typing, keeps the text and returns the keys to the options. */
  finishGateText(): void;
  /** After the gate was answered or approved: forgets its picks and returns the keys to the list or the tab bar. */
  closeGate(taskId: string): void;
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
  /** Some task is under the selected one in the graph. */
  readonly selectedFoldable: boolean;
}

export interface KeyActionDeps extends FeatureDeps<KeyAction>, TaskGraphDeps {
  /** The file the next press of the file action opens. */
  readonly nextFile: string | undefined;
  /** Set while the approve prompt or the prompt before the answers are sent is open. */
  readonly pendingConfirm: PendingConfirm | undefined;
  /** Set while the new-task form is open. */
  readonly newTaskStep: NewTaskStep | undefined;
  /** Set between the first and second cancel press. */
  readonly armedCancel: ArmedCancel | undefined;
  /** The task list shows only the tasks a search matches. */
  readonly searching: boolean;
  /** Files tab: the folder under the cursor, and whether only the files a search matches show. */
  readonly changeTree: { readonly folder: string | undefined; readonly searching: boolean };
  /** The Overview's selected artifact link; set only while Overview shows one. copy and open act on it. */
  readonly selectedLink: string | undefined;
  /** The selected task's valid gate, on the dashboard or in the task view, focused or not. */
  readonly gateTarget: GateTarget | undefined;
  /** The state of `gateTarget`; undefined without one. */
  readonly gatePanel: GatePanelState | undefined;
  readonly launcher: EditorLauncher;
  readonly clipboard: Clipboard;
  readonly linkOpener: LinkOpener;
  readonly controls: TuiControls;
  readonly stagePicker: StagePickerControl;
  readonly gateBoards: GateBoardsControl;
  readonly layoutRequest: LayoutKeysControl;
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
  const view = requireSelected(deps);
  const { id, status } = view.task;
  const effect = pauseKeyEffect(view);
  if (effect === 'pause') {
    deps.app.pause(id, { source: 'tui' });
    deps.controls.notify(status === 'awaiting_tasks' ? `Pausing ${id}.` : `Pausing ${id} after the current turn.`);

    return;
  }
  deps.app.resume(id);
  deps.controls.leavePrompt();
  deps.controls.notify(effect === 'start' ? `Started ${id}.` : `Resumed ${id}.`);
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

/** " (press esc)"; empty when no key is bound. */
function pressHint(key: string | undefined): string {
  return key === undefined ? '' : ` (press ${key})`;
}

/** Names the key that clears the search of the task list. */
function clearSearchHint(deps: KeyActionDeps): string {
  return pressHint(deps.firstKey('clear-search', 'dashboard'));
}

/** Why a fold key does nothing during a search. `hint` names the key that clears it. */
function foldBlockedBySearch(hint: string): string {
  return `Clear the search first${hint}: it shows every match.`;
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

  return deps.searching ? foldBlockedBySearch(clearSearchHint(deps)) : undefined;
}

function toggleFold(deps: KeyActionDeps): void {
  const blocked = foldBlocked(deps);
  if (blocked !== undefined) {
    deps.controls.notify(blocked);

    return;
  }
  const { task } = requireSelected(deps);
  if (!deps.selectedFoldable) {
    deps.controls.notify(`No task is under ${task.id} in the graph.`);

    return;
  }
  deps.controls.toggleFold(task.id);
}

function toggleFolder(deps: KeyActionDeps): void {
  const { folder, searching } = deps.changeTree;
  if (searching) {
    deps.controls.notify(foldBlockedBySearch(pressHint(deps.firstKey('nav-back', 'files'))));

    return;
  }
  if (folder === undefined) {
    deps.controls.notify('Select a folder to collapse it.');

    return;
  }
  deps.controls.toggleFolder(folder);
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
  deps.controls.openApproval({ kind: 'approve', taskId: task.id, stage: task.stage });
}

/** Asks before splitting; throws the reason when there is no valid split to accept. */
function requestSplit(deps: KeyActionDeps): void {
  const { task } = requireSelected(deps);
  deps.app.proposedSplit(task.id);

  deps.controls.openApproval({ kind: 'split', taskId: task.id, stage: task.stage });
}

/** Asks to send the gate's answers, or to approve a gate that asks nothing. */
function submitGate(deps: KeyActionDeps): void {
  const { gateTarget, gatePanel, controls } = deps;
  if (gateTarget === undefined || gatePanel === undefined) {
    throw new Error('No gate to answer.');
  }
  const { taskId, gate } = gateTarget;
  if (gate.questions.length === 0) {
    controls.openConfirm({ kind: 'approve', taskId, stage: gate.stage });

    return;
  }
  const count = answeredCount(gate, gatePanel);
  if (count.answered === 0) {
    controls.notify(`${taskId}: no question is answered yet.`);

    return;
  }
  controls.openConfirm({ kind: 'answer', taskId, ...count, answers: gateAnswers(gate, gatePanel) });
}

function requirePending(deps: KeyActionDeps): PendingConfirm {
  if (deps.pendingConfirm === undefined) {
    throw new Error('Nothing to confirm.');
  }

  return deps.pendingConfirm;
}

/** Sends what the prompt asked about; returns the status text. */
function sendPending(app: FactoryAppApi, pending: PendingConfirm): string {
  const { taskId } = pending;
  if (pending.kind === 'answer') {
    app.answer(taskId, pending.answers, 'tui');

    return `Answered ${taskId}; the stage will revise.`;
  }
  if (pending.kind === 'split') {
    const { created, unfinished } = app.split(taskId, 'tui');

    return [`Split ${taskId} into ${created.map(task => task.taskId).join(', ')}.`, ...unfinished].join(' ');
  }
  app.approve(taskId, 'tui');

  return `Approved ${pending.stage} for ${taskId}.`;
}

/** Closes the prompt first, so a thrown error leaves the dashboard usable with the picks kept. */
function confirmPending(deps: KeyActionDeps): void {
  const pending = requirePending(deps);
  deps.controls.closeConfirm();
  const sent = sendPending(deps.app, pending);
  if (pending.kind === 'split') {
    deps.controls.refreshChanges();
  }
  deps.controls.closeGate(pending.taskId);
  deps.controls.notify(sent);
}

const CANCELLED_TEXT: Record<PendingConfirm['kind'], string> = {
  answer: 'Nothing sent; your picks stay.',
  approve: 'Approval cancelled.',
  split: 'Split cancelled.',
};

function cancelPending(deps: KeyActionDeps): void {
  const { kind } = requirePending(deps);
  deps.controls.closeConfirm();
  deps.controls.notify(CANCELLED_TEXT[kind]);
}

function focusPrompt(deps: KeyActionDeps): void {
  const { task } = requireSelected(deps);
  if (promptRoute(task) === undefined) {
    const key = pressedKey(deps, 'focus-prompt');

    deps.controls.notify(
      `${task.id} is ${task.status}; ${key} messages a queued, blocked, failed, gated or running task.`
    );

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
type CoreDispatchedAction = Exclude<CoreAction, InputOnlyAction>;

const INPUT_ONLY: Readonly<Record<InputOnlyAction, true>> = {
  'send-message': true,
  'send-file-chat': true,
  'send-prompt': true,
  'form-submit-text': true,
};

export function isDispatchedAction(action: KeyAction): action is DispatchedAction {
  return !Object.hasOwn(INPUT_ONLY, action);
}

/**
 * Whether an action can change a task or its files, itself or through the program it opens; the App lists the tasks
 * again after those. Exhaustive so a new binding has to decide.
 */
const CORE_CHANGES_TASKS: Record<CoreDispatchedAction, boolean> = {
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
  'next-pane': false,
  'prev-pane': false,
  'show-log': false,
  'toggle-mouse': false,
  'toggle-task-graph': false,
  'toggle-fold': false,
  'toggle-folder': false,
  'toggle-all-folds': false,
  'toggle-edit-mode': false,
  'help-close': false,
  approve: false,
  'accept-split': false,
  reply: false,
  'reply-editor': true,
  talk: false,
  new: false,
  open: true,
  copy: false,
  file: true,
  pause: true,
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
  'focus-prompt': false,
  'leave-prompt': false,
  'focus-gate': false,
  'gate-up': false,
  'gate-down': false,
  'gate-leave': false,
  'gate-pick': false,
  'gate-submit': false,
  'gate-text-done': false,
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

assertDistinctActions([
  CORE_CHANGES_TASKS,
  INPUT_ONLY,
  ...Object.values(KEY_FEATURES).map(feature => feature.changesTasks),
]);

const CHANGES_TASKS: Record<DispatchedAction, boolean> = {
  ...CORE_CHANGES_TASKS,
  ...KEY_FEATURES.stagePicker.changesTasks,
  ...KEY_FEATURES.gateBoards.changesTasks,
  ...KEY_FEATURES.layoutRequest.changesTasks,
};

export function changesTasks(action: DispatchedAction): boolean {
  return CHANGES_TASKS[action];
}

function coreHandlers(deps: KeyActionDeps): Record<CoreDispatchedAction, KeyActionHandler> {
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
    'next-pane': () => {
      controls.navigate('next-pane');
    },
    'prev-pane': () => {
      controls.navigate('prev-pane');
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
    'toggle-folder': () => {
      toggleFolder(deps);
    },
    'toggle-all-folds': () => {
      toggleAllFolds(deps);
    },
    'toggle-edit-mode': () => {
      controls.toggleEditMode();
    },
    'help-close': () => {
      controls.closeHelp();
    },
    approve: () => {
      requestApproval(deps);
    },
    'accept-split': () => {
      requestSplit(deps);
    },
    reply: () => {
      controls.askReply(requireSelected(deps).task.id);
    },
    'reply-editor': () => replyInEditor(deps),
    talk: () => {
      controls.focusChat();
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
      confirmPending(deps);
    },
    'confirm-no': () => {
      cancelPending(deps);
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
    'gate-pick': () => {
      controls.pickGateOption();
    },
    'gate-submit': () => {
      submitGate(deps);
    },
    'gate-text-done': () => {
      controls.finishGateText();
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

/** One handler per dispatched action; exhaustive so a new binding cannot ship without behaviour. */
export function keyActionHandlers(deps: KeyActionDeps): Record<DispatchedAction, KeyActionHandler> {
  return {
    ...coreHandlers(deps),
    ...KEY_FEATURES.stagePicker.handlers(deps, deps.stagePicker),
    ...KEY_FEATURES.gateBoards.handlers(deps, deps.gateBoards),
    ...KEY_FEATURES.layoutRequest.handlers(deps, deps.layoutRequest),
  };
}

/** Sends a line typed after reply or in the Chat input. */
export function submitLine(
  app: FactoryAppApi,
  request: { purpose: LinePurpose; taskId: string; text: string }
): string {
  if (request.purpose === 'reply') {
    app.reply(request.taskId, request.text, 'tui');

    return `Replied to ${request.taskId}.`;
  }
  const { task } = app.getTask(request.taskId);
  const target = app.say(request.taskId, request.text);

  return target === 'brief' ? sentText(task.id, target) : sentMessage(task);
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
