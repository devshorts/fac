import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { STORE_QUESTION } from '../../src/testing/gate-fixture.js';
import { WebFixture } from '../../src/testing/web-fixture.js';
import { TASKS_EVENT } from '../../src/web/web-api-contracts.js';
import { type RunningWebServer, startWebServer } from '../../src/web/web-server.js';
import { App } from './app.js';
import { createDashboardClient } from './dashboard-client.js';
import { FakeEventSource } from './testing/fake-event-source.js';

const TASK_IDS = ['T-001', 'T-002', 'T-003', 'T-004'];

describe('dashboard page over a real server', () => {
  let fixture: WebFixture;
  let server: RunningWebServer;

  beforeAll(async () => {
    fixture = await WebFixture.create();

    server = await startWebServer({
      app: fixture.app,
      port: 0,
      watch: { coalesceMs: 50, pollMs: 60_000 },
      assetsDir: fixture.app.paths.factoryDir,
    });
  });

  afterAll(async () => {
    await server.close();
    await fixture.dispose();
  });

  function renderApp(): { events: FakeEventSource; section: (name: string) => HTMLElement } {
    const events = new FakeEventSource();

    const { container } = render(
      <App client={createDashboardClient(server.url)} openEvents={events.factory} clock={() => new Date(0)} />
    );

    const section = (name: string): HTMLElement => {
      const found = container.querySelector<HTMLElement>(`[data-section="${name}"]`);
      if (found === null) {
        throw new Error(`no ${name} section`);
      }

      return found;
    };

    return { events, section };
  }

  async function card(section: HTMLElement, taskId: string): Promise<HTMLElement> {
    return waitFor(() => {
      const found = section.querySelector<HTMLElement>(`[data-task-id="${taskId}"]`);
      if (found === null) {
        throw new Error(`no ${taskId} card`);
      }

      return found;
    });
  }

  it('lists every task and the tasks waiting on you with their commands', async () => {
    const { section } = renderApp();

    await waitFor(() => {
      const ids = [...section('tasks').querySelectorAll('tr[data-task-id]')].map(row =>
        row.getAttribute('data-task-id')
      );

      expect(ids.toSorted()).toEqual(TASK_IDS);
    });

    const gated = await card(section('waiting'), 'T-001');
    const blocked = await card(section('waiting'), 'T-004');

    expect(gated.textContent).toContain(STORE_QUESTION);
    expect(gated.textContent).toContain('fac answer T-001');
    expect(gated.textContent).toContain('fac approve T-001');
    expect(blocked.textContent).toContain('fac resume T-004');
    expect(blocked.textContent).not.toContain('fac approve');
    expect(section('waiting').querySelector('[data-task-id="T-002"]')).toBeNull();
  });

  it('shows a hostile brief as text in the detail panel', async () => {
    const { section } = renderApp();
    const row = await waitFor(() => within(section('tasks')).getByRole('button', { name: 'T-003' }));

    await userEvent.click(row);

    const detail = await waitFor(() => {
      const panel = section('detail');
      expect(panel.textContent).toContain('<script>alert(1)</script>');

      return panel;
    });

    expect(detail.querySelector('script, img')).toBeNull();
    expect(document.querySelectorAll('script')).toHaveLength(0);
  });

  it('refetches when the event stream names a changed task', async () => {
    const { events, section } = renderApp();

    await waitFor(() => {
      expect(section('tasks').textContent).toContain('Idle task');
    });

    fixture.retitle('T-002', 'Renamed idle task');
    events.fire(TASKS_EVENT, JSON.stringify({ taskIds: ['T-002'] }));

    await waitFor(() => {
      expect(section('tasks').textContent).toContain('Renamed idle task');
    });

    expect(events.urls).toEqual([new URL('/api/events', server.url).toString()]);
    expect(screen.getAllByText('Renamed idle task').length).toBeGreaterThan(0);
  });
});
