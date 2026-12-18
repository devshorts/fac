import { render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onTestFinished, vi } from 'vitest';

import type { RuntimeEnv } from '../../../src/env/runtime-env.js';
import type { GateQuestions } from '../../../src/tasks/gate-questions.js';

import { type GateTaskFields, WebFixture } from '../../../src/testing/web-fixture.js';
import { startWebServer } from '../../../src/web/web-server.js';
import { App } from '../app.js';
import { createDashboardClient } from '../dashboard-client.js';
import { FakeEventSource } from './fake-event-source.js';

export interface DashboardPageOptions {
  /** Default true; false renders the layout below 1200px. */
  wide?: boolean;
  /** The server's clock; defaults to the fixture's. */
  env?: Pick<RuntimeEnv, 'now'>;
  /** The gate T-001 waits at; defaults to the fixture's. */
  gate?: GateQuestions;
  /** Fields saved over T-001 once it waits at the gate. */
  gateTask?: GateTaskFields;
}

function stubNarrowLayout(): void {
  const narrow = Object.assign(window.matchMedia(''), { matches: false });
  const spy = vi.spyOn(window, 'matchMedia').mockReturnValue(narrow);

  onTestFinished(() => {
    spy.mockRestore();
  });
}

async function startServer(fixture: WebFixture, env: Pick<RuntimeEnv, 'now'>): Promise<string> {
  const server = await startWebServer({
    app: fixture.app,
    env,
    port: 0,
    watch: { coalesceMs: 50, pollMs: 60_000 },
    assetsDir: fixture.app.paths.factoryDir,
  });

  onTestFinished(() => server.close());

  return server.url;
}

/** The dashboard rendered over a real server and WebFixture's four tasks, all owned by the test that opens it. */
export class DashboardPage {
  private constructor(
    private readonly container: HTMLElement,
    readonly events: FakeEventSource,
    readonly fixture: WebFixture,
    readonly serverUrl: string
  ) {}

  /** Starts a WebFixture and server for this test, renders App, and registers cleanup with onTestFinished. */
  static async open({ wide = true, env, gate, gateTask }: DashboardPageOptions = {}): Promise<DashboardPage> {
    if (!wide) {
      stubNarrowLayout();
    }

    const fixture = await WebFixture.create(gate, gateTask);

    // Vitest runs these callbacks last-registered first, so the server closes before its files are deleted.
    onTestFinished(() => fixture.dispose());

    const serverUrl = await startServer(fixture, env ?? fixture.h.env);
    const events = new FakeEventSource();

    const { container } = render(
      <App client={createDashboardClient(serverUrl)} openEvents={events.factory} clock={() => new Date(0)} />
    );

    return new DashboardPage(container, events, fixture, serverUrl);
  }

  hasDetail(): boolean {
    return this.container.querySelector('[data-section="detail"]') !== null;
  }

  async rowButton(taskId: string): Promise<HTMLElement> {
    return waitFor(() => within(this.section('tasks')).getByRole('button', { name: taskId }));
  }

  /** The [data-section] element; throws when absent. */
  section(name: 'detail' | 'tasks' | 'waiting'): HTMLElement {
    const found = this.container.querySelector<HTMLElement>(`[data-section="${name}"]`);
    if (found === null) {
      throw new Error(`no ${name} section`);
    }

    return found;
  }

  /** Clicks the ID button and resolves with the panel once its Brief card has loaded. */
  async select(taskId: string): Promise<HTMLElement> {
    await userEvent.click(await this.rowButton(taskId));

    return waitFor(() => {
      const panel = this.section('detail');
      within(panel).getByRole('heading', { name: 'Brief' });

      return panel;
    });
  }

  async waitingCard(taskId: string): Promise<HTMLElement> {
    return waitFor(() => {
      const found = this.section('waiting').querySelector<HTMLElement>(`[data-task-id="${taskId}"]`);
      if (found === null) {
        throw new Error(`no ${taskId} card`);
      }

      return found;
    });
  }
}
