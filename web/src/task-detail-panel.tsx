import { useQuery } from '@tanstack/react-query';
import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';

import type { ChatEntry } from '../../src/views/chat-model.js';
import type { TaskStats } from '../../src/views/task-stats.js';

import { noteText, scopesLabel } from '../../src/views/task-labels.js';
import { stageStates } from '../../src/views/task-stages.js';
import { dayBreaks, formatClock } from '../../src/views/timestamp-labels.js';
import { BRIEF_LINES, type TaskDetailResponse, type TaskRow } from '../../src/web/web-api-contracts.js';
import { BriefMarkdown } from './brief-markdown.js';
import { CopyCommand } from './copy-command.js';
import { ApiRequestError, type DashboardClient, queryKeys } from './dashboard-client.js';
import { DetailCard } from './detail-card.js';
import { detailPollMs } from './detail-poll.js';
import { compactCount, shortDuration } from './durations.js';
import { StageTimesCard } from './stage-times-card.js';
import { StatusPill } from './status-pill.js';
import { statusTone } from './task-row-view.js';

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

function ChatTail({ entries }: { entries: readonly ChatEntry[] }) {
  const days = dayBreaks(entries, entry => entry.at);

  return entries.map((entry, index) => {
    const day = days[index];

    return (
      <Fragment key={index}>
        {day === undefined ? null : <div className="chat-day muted">{day}</div>}
        <div className="chat-entry">
          <span className="chat-clock muted">{formatClock(entry.at)}</span> {chatSpeaker(entry)} {chatText(entry)}
        </div>
      </Fragment>
    );
  });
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
      <StageTimesCard
        timeline={detail.timeline}
        runs={detail.view.task.runs}
        explanations={detail.runs}
        tone={statusTone(detail.view)}
      />
      <div className="grid2">
        <DetailCard title="Brief" empty={detail.briefMarkdown === '' ? 'No brief.md yet.' : undefined}>
          <BriefMarkdown source={detail.briefMarkdown} />
          <div className="muted footnote">First {BRIEF_LINES} lines of brief.md</div>
        </DetailCard>
        <DetailCard title="Artifacts" empty={detail.artifacts.length === 0 ? 'No links yet' : undefined}>
          <ul className="mono">
            {detail.artifacts.map(artifact => (
              <li key={artifact.url}>
                <a href={artifact.url} target="_blank" rel="noopener noreferrer">
                  {artifact.label}
                </a>
              </li>
            ))}
          </ul>
        </DetailCard>
      </div>
      <DetailCard title="Decisions" empty={detail.decisions.length === 0 ? 'No decisions yet.' : undefined}>
        <ul>
          {detail.decisions.map((decision, index) => (
            <li key={index}>{decision}</li>
          ))}
        </ul>
      </DetailCard>
      <DetailCard title="Chat" empty={detail.chatTail.length === 0 ? 'No chat yet.' : undefined}>
        <ChatTail entries={detail.chatTail} />
      </DetailCard>
      <DetailCard title="Session" empty={detail.session === undefined ? 'No agent session yet.' : undefined}>
        <div className="mono muted">{detail.session}</div>
        <CopyCommand command={detail.openCommand} />
        <div className="muted">{statsLine(detail.stats)}</div>
      </DetailCard>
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
  return useQuery({
    queryKey: queryKeys.task(taskId),
    queryFn: () => client.fetchTaskDetail(taskId),
    refetchInterval: query => detailPollMs(query.state.data),
  });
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

/** The selected task's stage times, brief, artifacts, decisions, chat and session, docked below the board or over it. */
export function TaskDetailPanel({ client, taskId, row, overlay, onClose }: TaskDetailPanelProps) {
  const query = useTaskDetail(client, taskId);
  const heading = useRef<HTMLDivElement>(null);
  const shown = query.data ?? row;
  const scopes = shown === undefined ? undefined : scopesLabel(shown.view.task);
  const note = shown === undefined ? undefined : noteText(shown.view);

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
      {scopes !== undefined && <div>Scopes: {scopes}</div>}
      {note !== undefined && <div>{note}</div>}
      <DetailBody taskId={taskId} query={query} />
    </aside>
  );
}
