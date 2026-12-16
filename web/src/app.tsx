import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';

import { type DashboardClient, queryKeys } from './dashboard-client.js';
import { TaskDetailPanel } from './task-detail-panel.js';
import { TasksSection } from './tasks-section.js';
import { type ConnectionState, type EventSourceFactory, useTaskEvents } from './use-task-events.js';
import { useWideLayout } from './use-wide-layout.js';
import { WaitingSection } from './waiting-section.js';

const NO_STAGES: readonly string[] = [];

export interface AppProps {
  client: DashboardClient;
  openEvents: EventSourceFactory;
  /** Wall clock for elapsed times; main.tsx passes () => new Date(). */
  clock: () => Date;
}

function liveStatus(connection: ConnectionState, updatedAt: string | undefined): { tone: string; text: string } {
  if (connection === 'lost') {
    return { tone: 'yellow', text: 'Reconnecting' };
  }

  return updatedAt === undefined
    ? { tone: 'dim', text: 'Connecting' }
    : { tone: 'green', text: `Live, updated ${updatedAt}` };
}

function LiveIndicator({ connection, updatedAt }: { connection: ConnectionState; updatedAt: string | undefined }) {
  const { tone, text } = liveStatus(connection, updatedAt);

  return (
    <span className="live" role="status">
      <span className={`dot dot-${tone}`} aria-hidden="true" />
      {text}
    </span>
  );
}

function bannerText(
  connection: ConnectionState,
  updatedAt: string | undefined,
  error: Error | null
): string | undefined {
  if (connection === 'lost') {
    const asOf = updatedAt === undefined ? '' : ` Showing tasks as of ${updatedAt};`;

    return `Lost connection to fac web.${asOf} retrying.`;
  }

  return error === null ? undefined : `Could not load tasks: ${error.message}`;
}

/** The task's table row; its waiting card carries the same data-task-id. */
function taskTableRow(taskId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`tr[data-task-id="${taskId}"]`);
}

/** Keeps the selected row in view above the docked panel: on open, on a new selection, and when the window widens. */
function useSelectedRowInView(selectedId: string | undefined, docked: boolean): void {
  useEffect(() => {
    if (docked && selectedId !== undefined) {
      taskTableRow(selectedId)?.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedId, docked]);
}

function Dashboard({ client, openEvents, clock }: AppProps) {
  const queryClient = useQueryClient();
  const connection = useTaskEvents(queryClient, client, openEvents);
  const dashboard = useQuery({ queryKey: queryKeys.dashboard, queryFn: () => client.fetchDashboard() });
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const wide = useWideLayout();
  const rows = dashboard.data?.tasks;
  const stages = dashboard.data?.stages ?? NO_STAGES;
  const { dataUpdatedAt } = dashboard;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a refresh moves the elapsed times on, also when the rows are equal
  const now = useMemo(() => clock(), [clock, dataUpdatedAt]);
  const updatedAt = dataUpdatedAt === 0 ? undefined : format(dataUpdatedAt, 'HH:mm:ss');
  const waitingCount = rows?.filter(row => row.view.needsYou).length ?? 0;

  useEffect(() => {
    document.title = waitingCount > 0 ? `fac: ${waitingCount} waiting` : 'fac dashboard';
  }, [waitingCount]);

  const close = useCallback(() => {
    const closing = selectedId;

    // Commit the close first: an inert board refuses focus, and focus scrolls the row into view in the final layout.
    flushSync(() => {
      setSelectedId(undefined);
    });

    if (closing !== undefined) {
      document.querySelector<HTMLElement>(`[data-row-button="${closing}"]`)?.focus();
    }
  }, [selectedId]);

  const banner = bannerText(connection, updatedAt, dashboard.error);
  const overlay = selectedId !== undefined && !wide;
  const docked = selectedId !== undefined && wide;
  useSelectedRowInView(selectedId, docked);

  return (
    <div className={docked ? 'app with-panel' : 'app'}>
      <header className="top">
        <span className="name mono">fac</span>
        <span className="muted">Dashboard</span>
        <LiveIndicator connection={connection} updatedAt={updatedAt} />
      </header>
      {banner !== undefined && (
        <div className="banner" role="alert">
          {banner}
        </div>
      )}
      <main inert={overlay}>
        <WaitingSection rows={rows} />
        <TasksSection stages={stages} rows={rows} selectedId={selectedId} onSelect={setSelectedId} now={now} />
      </main>
      {selectedId !== undefined && (
        <TaskDetailPanel
          client={client}
          taskId={selectedId}
          row={rows?.find(row => row.view.task.id === selectedId)}
          overlay={overlay}
          onClose={close}
        />
      )}
    </div>
  );
}

/** The read-only dashboard: waiting cards, the task table and a detail panel, refreshed by server events. */
export function App(props: AppProps) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })
  );

  return (
    <QueryClientProvider client={queryClient}>
      <Dashboard {...props} />
    </QueryClientProvider>
  );
}
