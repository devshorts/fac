import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { TaskRow } from '../../src/web/web-api-contracts.js';
import { queryKeys, type DashboardClient } from './dashboard-client.js';
import { TaskDetailPanel } from './task-detail-panel.js';
import { TaskTable } from './task-table.js';
import { useTaskEvents, type ConnectionState, type EventSourceFactory } from './use-task-events.js';
import { useWideLayout } from './use-wide-layout.js';
import { WaitingSection } from './waiting-section.js';

export interface AppProps {
  client: DashboardClient;
  openEvents: EventSourceFactory;
  /** Wall clock for elapsed times; main.tsx passes () => new Date(). */
  clock: () => Date;
}

function LiveIndicator({ connection, updatedAt }: { connection: ConnectionState; updatedAt: string | undefined }) {
  const [tone, text] =
    connection === 'lost'
      ? ['yellow', 'Reconnecting']
      : updatedAt === undefined
        ? ['dim', 'Connecting']
        : ['green', `Live, updated ${updatedAt}`];
  return (
    <span className="live" role="status">
      <span className={`dot dot-${tone}`} aria-hidden="true" />
      {text}
    </span>
  );
}

function bannerText(connection: ConnectionState, updatedAt: string | undefined, error: Error | null): string | undefined {
  if (connection === 'lost') {
    const asOf = updatedAt === undefined ? '' : ` Showing tasks as of ${updatedAt};`;
    return `Lost connection to fac web.${asOf} retrying.`;
  }
  return error === null ? undefined : `Could not load tasks: ${error.message}`;
}

function TasksSection(props: {
  rows: readonly TaskRow[] | undefined;
  selectedId: string | undefined;
  onSelect: (taskId: string) => void;
  now: Date;
}) {
  const [showDone, setShowDone] = useState(false);
  const all = props.rows;
  const doneCount = all?.filter((row) => row.view.task.status === 'done').length ?? 0;
  const visible = all?.filter((row) => showDone || row.view.task.status !== 'done');

  const empty =
    all?.length === 0
      ? 'No tasks. Create one with fac new <title>.'
      : visible?.length === 0
        ? 'Every task is done. Check Show done to list them.'
        : undefined;
  return (
    <section data-section="tasks" aria-labelledby="tasks-heading">
      <div className="section-head">
        <h2 id="tasks-heading">
          Tasks{visible !== undefined && <span className="count"> ({visible.length})</span>}
        </h2>
        <label className="toggle">
          <input type="checkbox" checked={showDone} onChange={(event) => setShowDone(event.target.checked)} /> Show done (
          {doneCount})
        </label>
      </div>
      {visible === undefined && <div className="muted">Loading tasks...</div>}
      {empty !== undefined && <div className="muted">{empty}</div>}
      {visible !== undefined && visible.length > 0 && (
        <TaskTable rows={visible} selectedId={props.selectedId} onSelect={props.onSelect} now={props.now} />
      )}
    </section>
  );
}

function Dashboard({ client, openEvents, clock }: AppProps) {
  const queryClient = useQueryClient();
  const connection = useTaskEvents(queryClient, client, openEvents);
  const dashboard = useQuery({ queryKey: queryKeys.dashboard, queryFn: () => client.fetchDashboard() });
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const wide = useWideLayout();
  const rows = dashboard.data?.tasks;
  const now = useMemo(() => clock(), [clock, rows]);
  const updatedAt = dashboard.dataUpdatedAt === 0 ? undefined : format(dashboard.dataUpdatedAt, 'HH:mm:ss');
  const waitingCount = rows?.filter((row) => row.view.needsYou).length ?? 0;

  useEffect(() => {
    document.title = waitingCount > 0 ? `fac: ${waitingCount} waiting` : 'fac dashboard';
  }, [waitingCount]);

  const close = useCallback(() => {
    const closing = selectedId;
    setSelectedId(undefined);
    if (closing !== undefined) document.querySelector<HTMLElement>(`[data-row-button="${closing}"]`)?.focus();
  }, [selectedId]);

  const banner = bannerText(connection, updatedAt, dashboard.error);
  const overlay = selectedId !== undefined && !wide;
  return (
    <div className="app">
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
      <div className={selectedId === undefined ? 'layout' : 'layout with-panel'}>
        <main inert={overlay}>
          <WaitingSection rows={rows} />
          <TasksSection rows={rows} selectedId={selectedId} onSelect={setSelectedId} now={now} />
        </main>
        {selectedId !== undefined && (
          <TaskDetailPanel
            client={client}
            taskId={selectedId}
            row={rows?.find((row) => row.view.task.id === selectedId)}
            overlay={overlay}
            onClose={close}
          />
        )}
      </div>
    </div>
  );
}

/** The read-only dashboard: waiting cards, the task table and a detail panel, refreshed by server events. */
export function App(props: AppProps) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <Dashboard {...props} />
    </QueryClientProvider>
  );
}
