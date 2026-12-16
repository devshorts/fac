import type { QueryClient } from '@tanstack/react-query';

import { useEffect, useState } from 'react';

import { TASKS_EVENT, type TasksChangedEvent } from '../../src/web/web-api-contracts.js';
import { type DashboardClient, queryKeys } from './dashboard-client.js';

/** The part of the browser's EventSource the page uses. */
export interface TaskEventStream {
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
}

export type EventSourceFactory = (url: string) => TaskEventStream;

/** connecting: before the first open; live: open; lost: the stream dropped and EventSource is retrying. */
export type ConnectionState = 'connecting' | 'live' | 'lost';

/**
 * Listens to /api/events: a tasks event invalidates the dashboard and each named task's detail; reopening after a
 * drop invalidates every query, since events were missed meanwhile.
 */
export function useTaskEvents(
  queryClient: QueryClient,
  client: DashboardClient,
  openEvents: EventSourceFactory
): ConnectionState {
  const [state, setState] = useState<ConnectionState>('connecting');

  useEffect(() => {
    let dropped = false;
    const stream = openEvents(client.eventsUrl);

    stream.addEventListener('open', () => {
      if (dropped) {
        void queryClient.invalidateQueries();
      }
      dropped = false;
      setState('live');
    });

    stream.addEventListener('error', () => {
      dropped = true;
      setState('lost');
    });

    stream.addEventListener(TASKS_EVENT, event => {
      const { taskIds } = JSON.parse(event.data) as TasksChangedEvent;
      void queryClient.invalidateQueries({ queryKey: queryKeys.dashboard });
      taskIds.forEach(id => void queryClient.invalidateQueries({ queryKey: queryKeys.task(id) }));
    });

    return () => {
      stream.close();
    };
  }, [queryClient, client, openEvents]);

  return state;
}
