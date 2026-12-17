import { expect, it } from 'vitest';

import { taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { taskNodeMark } from './task-node-mark.js';

it.each<{ options: TaskViewOptions; mark: string }>([
  { options: { status: 'running' }, mark: '\u25cf' },
  { options: { status: 'running', stale: true }, mark: '\u25d0' },
  { options: { status: 'awaiting_gate' }, mark: '\u25d0' },
  { options: { status: 'brainstorming' }, mark: '\u25d0' },
  { options: { status: 'awaiting_tasks' }, mark: '\u25d0' },
  { options: { status: 'blocked' }, mark: '\u25d0' },
  { options: { status: 'paused' }, mark: '\u25d0' },
  { options: { status: 'ready' }, mark: '\u25cb' },
  { options: { status: 'done' }, mark: '\u2713' },
  { options: { status: 'split' }, mark: '\u2713' },
  { options: { status: 'failed' }, mark: '\u2717' },
  { options: { status: 'cancelled' }, mark: '\u2717' },
])('marks a task with $options as $mark', ({ options, mark }) => {
  expect(taskNodeMark(taskView('T-001', options))).toBe(mark);
});
