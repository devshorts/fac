import { useQuery } from '@tanstack/react-query';
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';

import type { ChatEntry } from '../../src/views/chat-model.js';
import type { TaskStats } from '../../src/views/task-stats.js';

import { stageStates } from '../../src/views/task-stages.js';
import { BRIEF_LINES, type TaskDetailResponse, type TaskRow } from '../../src/web/web-api-contracts.js';
import { BriefMarkdown } from './brief-markdown.js';
import { CopyCommand } from './copy-command.js';
import { ApiRequestError, type DashboardClient, queryKeys } from './dashboard-client.js';
import { compactCount, shortDuration } from './durations.js';
import { StatusPill } from './status-pill.js';
import { statusTone } from './task-row-view.js';

function Card({ title, empty, children }: { title: string; empty: string | undefined; children?: ReactNode }) {
  return (
    <div className="box">
      <h3>{title}</h3>
      {empty === undefined ? children : <div className="muted">{empty}</div>}
    </div>
  );
}

function StageStrip({ row }: { row: TaskRow }) {
  const tone = statusTone(row.view);

  return (
    <div className="strip mono">
      {stageStates(row.stages, row.view.task).map(({ name, state }) => (
        <span key={name} className={state === 'current' ? `stage-current text-${tone}` : `stage-${state}`}>
          {name}
        </span>
      ))}
    </div>
  );
}

function chatSpeaker(entry: ChatEntry): ReactNode {
  return entry.kind === 'you' ? <span className="you">you</span> : <span className="persona">{entry.persona}</span>;
}

function chatText(entry: ChatEntry): string {
  if (entry.kind === 'agent') {
    return entry.item.kind === 'tool' ? `tool: ${entry.item.text}` : entry.item.text;
  }

  return entry.text ?? `${entry.type === 'approve' ? 'approved' : entry.type} ${entry.stage ?? ''}`.trim();
}

function totalTokens(stats: TaskStats): number {
  const { usage } = stats.total;

  return (
    (usage.inputTokens ?? 0) +
    (usage.outputTokens ?? 0) +
    (usage.cacheReadTokens ?? 0) +
    (usage.cacheCreationTokens ?? 0)
  );
}

function statsLine(stats: TaskStats): string {
  return `${stats.total.runs} runs, ${shortDuration(stats.total.wallMs)} wall time, ${compactCount(totalTokens(stats))} tokens`;
}

function DetailCards({ detail }: { detail: TaskDetailResponse }) {
  return (
    <>
      <div className="grid2">
        <Card title="Brief" empty={detail.briefMarkdown === '' ? 'No brief.md yet.' : undefined}>
          <BriefMarkdown source={detail.briefMarkdown} />
          <div className="muted footnote">First {BRIEF_LINES} lines of brief.md</div>
        </Card>
        <Card title="Artifacts" empty={detail.artifacts.length === 0 ? 'No links yet' : undefined}>
          <ul className="mono">
            {detail.artifacts.map(artifact => (
              <li key={artifact.url}>
                <a href={artifact.url} target="_blank" rel="noopener noreferrer">
                  {artifact.label}
                </a>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card title="Decisions" empty={detail.decisions.length === 0 ? 'No decisions yet.' : undefined}>
        <ul>
          {detail.decisions.map((decision, index) => (
            <li key={index}>{decision}</li>
          ))}
        </ul>
      </Card>
      <Card title="Chat" empty={detail.chatTail.length === 0 ? 'No chat yet.' : undefined}>
        {detail.chatTail.map((entry, index) => (
          <div key={index} className="chat-entry">
            {chatSpeaker(entry)} {chatText(entry)}
          </div>
        ))}
      </Card>
      <Card title="Session" empty={detail.session === undefined ? 'No agent session yet.' : undefined}>
        <div className="mono muted">{detail.session}</div>
        <CopyCommand command={detail.openCommand} />
        <div className="muted">{statsLine(detail.stats)}</div>
      </Card>
    </>
  );
}

function DetailBody({ taskId, query }: { taskId: string; query: ReturnType<typeof useTaskDetail> }) {
  if (query.data !== undefined) {
    return <DetailCards detail={query.data} />;
  }
  if (query.error instanceof ApiRequestError && query.error.status === 404) {
    return <div className="box">{taskId} no longer exists.</div>;
  }
  if (query.error !== null) {
    return (
      <div className="box error">
        Could not load {taskId}: {query.error.message}
      </div>
    );
  }

  return <div className="muted">Loading {taskId}...</div>;
}

function useTaskDetail(client: DashboardClient, taskId: string) {
  return useQuery({ queryKey: queryKeys.task(taskId), queryFn: () => client.fetchTaskDetail(taskId) });
}

export interface TaskDetailPanelProps {
  client: DashboardClient;
  taskId: string;
  /** The task's dashboard row, for the header before the detail arrives; undefined once the task is gone. */
  row: TaskRow | undefined;
  /** Below 1200px the panel overlays the board as a modal dialog. */
  overlay: boolean;
  onClose: () => void;
}

/** The selected task's brief, artifacts, decisions, chat and session, docked below the board or over it. */
export function TaskDetailPanel({ client, taskId, row, overlay, onClose }: TaskDetailPanelProps) {
  const query = useTaskDetail(client, taskId);
  const heading = useRef<HTMLDivElement>(null);
  const shown = query.data ?? row;

  useEffect(() => {
    heading.current?.focus();
  }, [taskId]);

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      onClose();
    }
  };

  return (
    <aside
      className={overlay ? 'panel overlay' : 'panel docked'}
      data-section="detail"
      aria-label={`${taskId} detail`}
      role={overlay ? 'dialog' : undefined}
      aria-modal={overlay ? true : undefined}
      onKeyDown={onKeyDown}
    >
      <div className="card-head">
        <div className="panel-heading" ref={heading} tabIndex={-1}>
          <span className="id mono">{taskId}</span> <span className="title">{shown?.view.task.title}</span>
        </div>
        {shown !== undefined && <StatusPill view={shown.view} />}
        <button type="button" className="button close" onClick={onClose}>
          Close
        </button>
      </div>
      {shown !== undefined && <StageStrip row={shown} />}
      {shown?.view.task.note !== undefined && <div>{shown.view.task.note}</div>}
      <DetailBody taskId={taskId} query={query} />
    </aside>
  );
}
