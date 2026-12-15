import path from 'node:path';

import type { FactoryAppApi, TaskView } from '../engine/engine-contracts.js';
import type { TaskStatus } from '../tasks/task-state.js';
import { resumeCommandLine } from '../views/task-labels.js';
import type { Clipboard } from './clipboard.js';
import { draftTemplate, parseDraft, parseNewTaskDraft } from './editor-draft.js';
import { editFile, editText, type EditorLauncher } from './editor-launch.js';
import type { KeyAction } from './key-bindings.js';

export type LinePurpose = 'reply' | 'talk';

/** What the key handlers may do to the screen. */
export interface TuiControls {
  notify(text: string): void;
  askLine(purpose: LinePurpose, taskId: string): void;
  moveSelection(delta: number): void;
  toggleAll(): void;
  showHelp(): void;
  quit(): void;
  /** Moves the f cursor to the next task file. */
  advanceFile(): void;
}

export interface KeyActionDeps {
  readonly app: FactoryAppApi;
  readonly selected: TaskView | undefined;
  /** File the next f press opens. */
  readonly nextFile: string | undefined;
  readonly launcher: EditorLauncher;
  readonly clipboard: Clipboard;
  readonly controls: TuiControls;
}

export type KeyActionHandler = () => void | Promise<void>;

function requireSelected(deps: KeyActionDeps): TaskView {
  if (deps.selected === undefined) {
    throw new Error('No task selected.');
  }
  return deps.selected;
}

async function replyInEditor(deps: KeyActionDeps): Promise<void> {
  const { task } = requireSelected(deps);
  const template = draftTemplate(`Reply to ${task.id} at stage ${task.stage}. Save empty to cancel.`);
  const text = parseDraft(await editText(deps.launcher, template));
  if (text === undefined) {
    deps.controls.notify('Reply cancelled (empty).');
    return;
  }
  deps.app.reply(task.id, text);
  deps.controls.notify(`Replied to ${task.id}.`);
}

async function newTaskInEditor(deps: KeyActionDeps): Promise<void> {
  const template = draftTemplate('First line is the title; the rest is the brief. Save empty to cancel.');
  const draft = parseNewTaskDraft(await editText(deps.launcher, template));
  if (draft === undefined) {
    deps.controls.notify('New task cancelled (empty).');
    return;
  }
  const task = deps.app.newTask({ title: draft.title, brief: draft.brief, start: true });
  deps.controls.notify(`Created ${task.id} on ${task.branch}.`);
}

async function openSession(deps: KeyActionDeps): Promise<void> {
  const view = requireSelected(deps);
  if (view.driverAlive) {
    deps.controls.notify(`${view.task.id} is running: pause or stop first, or press c.`);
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
  const { task } = requireSelected(deps);
  const target = deps.app.resumeTarget(task.id);
  if (target === undefined) {
    deps.controls.notify(`${task.id} has no agent session yet.`);
    return;
  }
  const line = resumeCommandLine(target);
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

const RESUMABLE: ReadonlySet<TaskStatus> = new Set(['paused', 'blocked', 'failed']);

function togglePause(deps: KeyActionDeps): void {
  const { task, driverAlive } = requireSelected(deps);
  if (task.status === 'ready' && !driverAlive) {
    deps.app.resume(task.id);
    deps.controls.notify(`Started ${task.id}.`);
    return;
  }
  if (RESUMABLE.has(task.status)) {
    deps.app.resume(task.id);
    deps.controls.notify(`Resumed ${task.id}.`);
    return;
  }
  deps.app.pause(task.id);
  deps.controls.notify(`Pausing ${task.id} after the current turn.`);
}

function onSelected(deps: KeyActionDeps, apply: (taskId: string) => string): KeyActionHandler {
  return () => {
    deps.controls.notify(apply(requireSelected(deps).task.id));
  };
}

/** One handler per key action; exhaustive over KeyAction so a new binding cannot ship without behaviour. */
export function keyActionHandlers(deps: KeyActionDeps): Record<KeyAction, KeyActionHandler> {
  const { app, controls } = deps;
  return {
    up: () => controls.moveSelection(-1),
    down: () => controls.moveSelection(1),
    approve: onSelected(deps, (id) => {
      app.approve(id);
      return `Approved ${id}.`;
    }),
    reply: () => controls.askLine('reply', requireSelected(deps).task.id),
    'reply-editor': () => replyInEditor(deps),
    talk: () => controls.askLine('talk', requireSelected(deps).task.id),
    new: () => newTaskInEditor(deps),
    open: () => openSession(deps),
    copy: () => copyResume(deps),
    file: () => openTaskFile(deps),
    pause: () => togglePause(deps),
    stop: onSelected(deps, (id) => {
      app.stop(id);
      return `Stopping ${id}.`;
    }),
    clean: onSelected(deps, (id) => {
      app.clean(id, { force: false });
      return `Removed the worktree of ${id}.`;
    }),
    all: () => controls.toggleAll(),
    help: () => controls.showHelp(),
    quit: () => controls.quit(),
  };
}

/** Sends a line typed after r or t. */
export function submitLine(app: FactoryAppApi, request: { purpose: LinePurpose; taskId: string; text: string }): string {
  if (request.purpose === 'reply') {
    app.reply(request.taskId, request.text);
    return `Replied to ${request.taskId}.`;
  }
  app.say(request.taskId, request.text);
  return `Sent to ${request.taskId}.`;
}
