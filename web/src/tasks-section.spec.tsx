import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import type { TaskStatus } from '../../src/tasks/task-state.js';
import type { TaskRow } from '../../src/web/web-api-contracts.js';

import { taskView } from '../../src/testing/fake-factory-app.js';
import { TasksSection } from './tasks-section.js';

interface RowStages {
  stages?: string[];
  stage?: string;
}

const STAGES = ['plan', 'plan-review', 'build', 'pr'];

function row(id: string, status: TaskStatus, { stages = STAGES, stage = 'build' }: RowStages = {}): TaskRow {
  return {
    view: taskView(id, { status, stage }),
    stages,
    persona: undefined,
    pullRequest: undefined,
    waiting: undefined,
    keyFile: undefined,
    gate: undefined,
    next: undefined,
    openCommand: `fac open ${id}`,
  };
}

function listedIds(): (string | null)[] {
  return [...document.querySelectorAll('tr[data-task-id]')].map(tr => tr.getAttribute('data-task-id'));
}

/** Each stage position of a task's row as [class, title, aria-label]. */
function positions(taskId: string): [string, string | null, string | null][] {
  return [...document.querySelectorAll(`tr[data-task-id="${taskId}"] .segments > *`)].map(position => [
    position.className,
    position.getAttribute('title'),
    position.getAttribute('aria-label'),
  ]);
}

function labels(taskId: string): (string | null)[] {
  return positions(taskId).map(([, , label]) => label);
}

const SKIPPED = ['segment segment-skipped', null, null];

describe('tasks section', () => {
  const rows = [row('T-001', 'ready'), row('T-002', 'cancelled'), row('T-003', 'done'), row('T-004', 'split')];

  it('hides done, cancelled and split tasks until the toggle is checked', async () => {
    render(
      <TasksSection stages={STAGES} rows={rows} selectedId={undefined} onSelect={() => undefined} now={new Date(0)} />
    );

    expect(listedIds()).toEqual(['T-001']);

    await userEvent.click(screen.getByRole('checkbox', { name: /Show done, cancelled and split \(3\)/ }));

    expect(listedIds().toSorted()).toEqual(['T-001', 'T-002', 'T-003', 'T-004']);
  });

  it('says every task is finished when only done, cancelled and split tasks exist', () => {
    const { container } = render(
      <TasksSection
        stages={STAGES}
        rows={rows.slice(1)}
        selectedId={undefined}
        onSelect={() => undefined}
        now={new Date(0)}
      />
    );

    expect(
      within(container).getByText(
        'Every task is done, cancelled or split. Check Show done, cancelled and split to list them.'
      )
    ).toBeTruthy();
  });
});

describe('stage positions', () => {
  function renderRows(...rows: TaskRow[]): void {
    render(
      <TasksSection stages={STAGES} rows={rows} selectedId={undefined} onSelect={() => undefined} now={new Date(0)} />
    );
  }

  it('gives each stage the same position in a row that skips a stage', () => {
    renderRows(row('T-001', 'running'), row('T-002', 'running', { stages: ['plan', 'build', 'pr'] }));

    expect(positions('T-001')).toEqual([
      ['segment segment-done', 'plan: done', 'plan: done'],
      ['segment segment-done', 'plan-review: done', 'plan-review: done'],
      ['segment segment-cyan', 'build: current', 'build: current'],
      ['segment segment-future', 'pr: future', 'pr: future'],
    ]);

    expect(positions('T-002')).toEqual([
      ['segment segment-done', 'plan: done', 'plan: done'],
      SKIPPED,
      ['segment segment-cyan', 'build: current', 'build: current'],
      ['segment segment-future', 'pr: future', 'pr: future'],
    ]);
  });

  it('leaves the position of a skipped stage blank when the task is done', async () => {
    renderRows(row('T-001', 'done', { stages: ['plan', 'build', 'pr'], stage: 'pr' }));

    await userEvent.click(screen.getByRole('checkbox', { name: /Show done, cancelled and split/ }));

    expect(positions('T-001')).toEqual([
      ['segment segment-done', 'plan: done', 'plan: done'],
      SKIPPED,
      ['segment segment-done', 'build: done', 'build: done'],
      ['segment segment-done', 'pr: done', 'pr: done'],
    ]);
  });

  it('puts stages missing from the shared list after it, at one position in every row', () => {
    renderRows(
      row('T-001', 'running', { stages: ['plan', 'build'] }),
      row('T-002', 'running', { stages: ['plan', 'audit', 'build', 'publish'] }),
      row('T-003', 'running', { stages: ['publish', 'build'] })
    );

    expect(labels('T-001')).toEqual(['plan: done', null, 'build: current', null, null, null]);
    expect(labels('T-002')).toEqual(['plan: done', null, 'build: current', null, 'audit: done', 'publish: future']);
    expect(labels('T-003')).toEqual([null, null, 'build: current', null, null, 'publish: done']);
  });

  it('adds no position for a stage that only a hidden task runs', async () => {
    renderRows(row('T-001', 'running'), row('T-002', 'done', { stages: ['plan', 'audit'], stage: 'audit' }));

    expect(labels('T-001')).toHaveLength(STAGES.length);

    await userEvent.click(screen.getByRole('checkbox', { name: /Show done, cancelled and split/ }));

    expect(labels('T-001')).toHaveLength(STAGES.length + 1);
    expect(labels('T-002')).toHaveLength(STAGES.length + 1);
  });

  it('keeps focus on the row button that selected the task', async () => {
    const rows = [row('T-001', 'running')];
    const now = new Date(0);

    function SelectableSection() {
      const [selectedId, setSelectedId] = useState<string | undefined>(undefined);

      return <TasksSection stages={STAGES} rows={rows} selectedId={selectedId} onSelect={setSelectedId} now={now} />;
    }

    render(<SelectableSection />);
    const button = screen.getByRole('button', { name: 'T-001' });

    await userEvent.click(button);

    expect(document.querySelector('tr.selected')).not.toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
