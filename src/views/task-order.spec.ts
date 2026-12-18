import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { taskView } from '../testing/fake-factory-app.js';
import { type DashboardRow, dashboardRows, rowStatusLabel } from './task-order.js';

const RUN = EngineFixtures.run({ stage: 'plan', startedAt: '2026-01-01T00:00:00.000Z' });

const VIEWS = [
  taskView('T-001', { status: 'running', runs: [RUN] }),
  taskView('T-002', { status: 'done', runs: [RUN] }),
  taskView('T-003', { status: 'awaiting_gate', runs: [RUN] }),
  taskView('T-004', { status: 'paused' }),
  taskView('T-005', { status: 'ready', queueRank: 'a2' }),
  taskView('T-006', { status: 'ready', queueRank: 'a0', dependsOn: ['T-003'] }),
  taskView('T-007', { status: 'ready', queueRank: 'a1', hold: { source: 'skill', reason: 'waits for T-011' } }),
  taskView('T-008', { status: 'ready', queueRank: 'a3', dependsOn: ['T-002', 'T-001'], hold: { source: 'cli' } }),
  taskView('T-009', { status: 'blocked', runs: [RUN] }),
  taskView('T-010', { status: 'cancelled', runs: [RUN] }),
  taskView('T-011', { status: 'cancelled' }),
];

function summary(rows: readonly DashboardRow[]): string[] {
  return rows.map(row =>
    [row.group, row.view.task.id, row.queuePosition, row.queueStatus, row.waitMarker].filter(Boolean).join(' ')
  );
}

describe('dashboardRows', () => {
  it('lists active tasks, then the queue numbered by rank, and hides done and cancelled tasks', () => {
    expect(summary(dashboardRows(VIEWS, false))).toEqual([
      'active T-003',
      'active T-009',
      'active T-001',
      'active T-004',
      'queued T-006 1 waiting waits for T-003',
      'queued T-007 2 held held by skill: waits for T-011',
      'queued T-005 3 queued',
      'queued T-008 4 held waits for T-001; held by cli',
    ]);
  });

  it('shows done and cancelled tasks last when asked', () => {
    expect(summary(dashboardRows(VIEWS, true)).slice(-3)).toEqual(['done T-002', 'done T-010', 'done T-011']);
  });

  it('marks an active task that waits for other tasks, and not one that waits for a free slot', () => {
    const views = [
      taskView('T-012', { status: 'awaiting_tasks', runs: [RUN], waitsFor: ['T-001'] }),
      taskView('T-013', { status: 'awaiting_tasks', runs: [RUN] }),
    ];

    expect(summary(dashboardRows(views, false))).toEqual(['active T-012 waits for T-001', 'active T-013']);
  });

  it('puts every view in exactly one group', () => {
    const ids = dashboardRows(VIEWS, true).map(row => row.view.task.id);

    expect(ids.toSorted()).toEqual(VIEWS.map(view => view.task.id));
  });
});

describe('dashboardRows with a sort', () => {
  it('reorders active and done rows by title and keeps queue order', () => {
    const titles = ['kilo', 'zulu', 'Echo', 'alpha', 'Bravo', 'Delta', 'Charlie', 'Alpha', 'india', 'Hotel', 'golf'];
    const views = VIEWS.map((view, index) => ({ ...view, task: { ...view.task, title: titles[index] ?? '' } }));

    expect(summary(dashboardRows(views, true, 'title'))).toEqual([
      'active T-004',
      'active T-003',
      'active T-009',
      'active T-001',
      'queued T-006 1 waiting waits for T-003',
      'queued T-007 2 held held by skill: waits for T-011',
      'queued T-005 3 queued',
      'queued T-008 4 held waits for T-001; held by cli',
      'done T-011',
      'done T-010',
      'done T-002',
    ]);
  });

  it('keeps the default order without a sort', () => {
    expect(dashboardRows(VIEWS, true, 'default')).toEqual(dashboardRows(VIEWS, true));
  });
});

describe('dashboardRows with a held task', () => {
  it('lists it with the tasks that wait on the person, before running ones', () => {
    const held = taskView('T-020', { status: 'brainstorming', runs: [RUN] });

    expect(summary(dashboardRows([...VIEWS.slice(0, 1), held], false))).toEqual(['active T-020', 'active T-001']);
  });
});

describe('rowStatusLabel', () => {
  it('names the queue status of a queued task and the task status of any other', () => {
    const labels = dashboardRows(VIEWS, true).map(row => `${row.view.task.id} ${rowStatusLabel(row)}`);

    expect(labels).toEqual([
      'T-003 awaiting_gate',
      'T-009 blocked',
      'T-001 running',
      'T-004 paused',
      'T-006 waiting',
      'T-007 held',
      'T-005 queued',
      'T-008 held',
      'T-002 done',
      'T-010 cancelled',
      'T-011 cancelled',
    ]);
  });

  it('marks a task that will hold for a talk, queued or started', () => {
    const brainstorm = { untilStop: true as const };

    const views = [
      taskView('T-001', { status: 'running', runs: [RUN], brainstorm }),
      taskView('T-002', { status: 'ready', queueRank: 'a0', brainstorm }),
      taskView('T-003', { status: 'ready', queueRank: 'a1', brainstorm, hold: { source: 'cli' } }),
    ];

    expect(dashboardRows(views, false).map(rowStatusLabel)).toEqual([
      'running (brainstorm)',
      'queued (brainstorm)',
      'held (brainstorm)',
    ]);
  });
});
