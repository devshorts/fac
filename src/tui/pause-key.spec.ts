import { describe, expect, it } from 'vitest';

import { taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { pauseKeyFooterEffect } from './pause-key.js';

describe('pauseKeyFooterEffect', () => {
  it.each<{ name: string; task: TaskViewOptions; effect: string | undefined }>([
    { name: 'running', task: { status: 'running' }, effect: 'pause' },
    { name: 'stale', task: { status: 'running', stale: true }, effect: 'resume' },
    { name: 'queued', task: { status: 'ready' }, effect: 'start' },
    { name: 'held', task: { status: 'ready', hold: { source: 'cli' } }, effect: 'start' },
    { name: 'starting', task: { status: 'ready', driverAlive: true }, effect: 'pause' },
    { name: 'waiting', task: { status: 'awaiting_tasks', waitsFor: ['T-009'] }, effect: 'pause' },
    { name: 'no longer waiting', task: { status: 'awaiting_tasks' }, effect: 'resume' },
    { name: 'paused', task: { status: 'paused' }, effect: 'resume' },
    { name: 'gated', task: { status: 'awaiting_gate' }, effect: undefined },
    { name: 'brainstorming', task: { status: 'brainstorming' }, effect: undefined },
    { name: 'done', task: { status: 'done' }, effect: undefined },
    { name: 'cancelled', task: { status: 'cancelled' }, effect: undefined },
  ])('is $effect for a $name task', ({ task, effect }) => {
    expect(pauseKeyFooterEffect(taskView('T-001', task))).toBe(effect);
  });

  it('is undefined with no task', () => {
    expect(pauseKeyFooterEffect(undefined)).toBeUndefined();
  });
});
