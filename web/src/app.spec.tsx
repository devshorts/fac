import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { STORE_QUESTION } from '../../src/testing/gate-fixture.js';
import { TASKS_EVENT } from '../../src/web/web-api-contracts.js';
import { DashboardPage } from './testing/dashboard-page.js';

const TASK_IDS = ['T-001', 'T-002', 'T-003', 'T-004'];

/** The aria-label of each stage position in a task's table row; null where the task skips the stage. */
function stageLabels(page: DashboardPage, taskId: string): (string | null)[] {
  const segments = page.section('tasks').querySelectorAll(`tr[data-task-id="${taskId}"] .segments > *`);

  return [...segments].map(segment => segment.getAttribute('aria-label'));
}

describe('dashboard page over a real server', () => {
  it('lists every task and the tasks waiting on you with their commands', async () => {
    const page = await DashboardPage.open();

    await waitFor(() => {
      const ids = [...page.section('tasks').querySelectorAll('tr[data-task-id]')].map(row =>
        row.getAttribute('data-task-id')
      );

      expect(ids.toSorted()).toEqual(TASK_IDS);
    });

    const gated = await page.waitingCard('T-001');
    const blocked = await page.waitingCard('T-004');

    expect(gated.textContent).toContain(STORE_QUESTION);
    expect(gated.textContent).toContain('fac answer T-001');
    expect(gated.textContent).toContain('fac approve T-001');
    expect(blocked.textContent).toContain('fac resume T-004');
    expect(blocked.textContent).not.toContain('fac approve');
    expect(page.section('waiting').querySelector('[data-task-id="T-002"]')).toBeNull();
  });

  it('shows a hostile brief as text in the detail panel', async () => {
    const page = await DashboardPage.open();

    const detail = await page.select('T-003');

    expect(detail.textContent).toContain('<script>alert(1)</script>');
    expect(detail.querySelector('script, img')).toBeNull();
    expect(document.querySelectorAll('script')).toHaveLength(0);
  });

  it('refetches when the event stream names a changed task', async () => {
    const page = await DashboardPage.open();

    await waitFor(() => {
      expect(page.section('tasks').textContent).toContain('Idle task');
    });

    page.fixture.retitle('T-002', 'Renamed idle task');
    page.events.fire(TASKS_EVENT, JSON.stringify({ taskIds: ['T-002'] }));

    await waitFor(() => {
      expect(page.section('tasks').textContent).toContain('Renamed idle task');
    });

    expect(page.events.urls).toEqual([new URL('/api/events', page.serverUrl).toString()]);
    expect(screen.getAllByText('Renamed idle task').length).toBeGreaterThan(0);
  });

  it('orders the stage segments by the workflow when the first row skips a stage', async () => {
    const page = await DashboardPage.open();
    const workflowStages = page.fixture.app.config.workflow.stages.map(stage => stage.name);
    await page.rowButton('T-001');

    page.fixture.blockSmallBuild('T-001');
    page.events.fire(TASKS_EVENT, JSON.stringify({ taskIds: ['T-001'] }));

    await waitFor(() => {
      expect(stageLabels(page, 'T-001').filter(label => label !== null)).toEqual(['build: current']);
    });

    const firstRow = page.section('tasks').querySelector('tr[data-task-id]');
    const laterRowStages = stageLabels(page, 'T-002').map(label => label?.split(':')[0]);

    expect(firstRow?.getAttribute('data-task-id')).toBe('T-001');
    expect(laterRowStages).toEqual(workflowStages);
    expect(stageLabels(page, 'T-001')).toEqual([null, 'build: current']);
  });
});
