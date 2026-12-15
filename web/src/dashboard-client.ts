import type { ApiError, DashboardResponse, TaskDetailResponse } from '../../src/web/web-api-contracts.js';

export interface DashboardClient {
  fetchDashboard(): Promise<DashboardResponse>;
  fetchTaskDetail(id: string): Promise<TaskDetailResponse>;
  readonly eventsUrl: string;
}

/** A non-2xx API answer; message is the server's ApiError text. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

async function errorText(response: Response): Promise<string> {
  try {
    return ((await response.json()) as ApiError).error;
  } catch {
    return `HTTP ${response.status}`;
  }
}

/** The fac web API at baseUrl; main.tsx passes window.location.origin. */
export function createDashboardClient(baseUrl: string): DashboardClient {
  const getJson = async <T>(pathname: string): Promise<T> => {
    const response = await fetch(new URL(pathname, baseUrl));
    if (!response.ok) {
      throw new ApiRequestError(response.status, await errorText(response));
    }

    return (await response.json()) as T;
  };

  return {
    fetchDashboard: () => getJson<DashboardResponse>('/api/dashboard'),
    fetchTaskDetail: id => getJson<TaskDetailResponse>(`/api/tasks/${encodeURIComponent(id)}`),
    eventsUrl: new URL('/api/events', baseUrl).toString(),
  };
}

export const queryKeys = {
  dashboard: ['dashboard'] as const,
  task: (id: string) => ['task', id] as const,
};
