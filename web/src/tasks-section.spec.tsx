import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { TaskStatus } from '../../src/tasks/task-state.js';
import { taskView } from '../../src/testing/fake-factory-app.js';
import type { TaskRow } from '../../src/web/web-api-contracts.js';
import { TasksSection } from './tasks-section.js';

function row(id: string, status: TaskStatus): TaskRow {
  return {
    view: taskView(id, { status }),
    stages: ['plan', 'build'],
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
  return [...document.querySelectorAll('tr[data-task-id]')].map((tr) => tr.getAttribute('data-task-id'));
}

describe('tasks section', () => {
  const rows = [row('T-001', 'ready'), row('T-002', 'cancelled'), row('T-003', 'done')];

  it('hides done and cancelled tasks until the toggle is checked', async () => {
    render(<TasksSection rows={rows} selectedId={undefined} onSelect={() => undefined} now={new Date(0)} />);

    expect(listedIds()).toEqual(['T-001']);

    await userEvent.click(screen.getByRole('checkbox', { name: /Show done and cancelled \(2\)/ }));

    expect(listedIds().toSorted()).toEqual(['T-001', 'T-002', 'T-003']);
  });

  it('says every task is finished when only done and cancelled tasks exist', () => {
    const { container } = render(
      <TasksSection rows={rows.slice(1)} selectedId={undefined} onSelect={() => undefined} now={new Date(0)} />,
    );

    expect(
      within(container).getByText('Every task is done or cancelled. Check Show done and cancelled to list them.'),
    ).toBeTruthy();
  });
});
