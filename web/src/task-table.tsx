import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import { useMemo } from 'react';

import type { TaskRow } from '../../src/web/web-api-contracts.js';

import { sizeLabel } from '../../src/views/task-labels.js';
import { type StageProgress, stageStates } from '../../src/views/task-stages.js';
import { StatusPill } from './status-pill.js';
import { inStageText, loopsText, statusTone, type Tone } from './task-row-view.js';

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, TaskRow>();

/** The shared stages in order, then stages only some rows run, in the order the rows first name them. */
function stagePositions(stages: readonly string[], rows: readonly TaskRow[]): string[] {
  return [...new Set([...stages, ...rows.flatMap(row => row.stages)])];
}

function StageSegment({ name, state, tone }: StageProgress & { tone: Tone }) {
  return (
    <i
      className={`segment segment-${state === 'current' ? tone : state}`}
      title={`${name}: ${state}`}
      aria-label={`${name}: ${state}`}
    />
  );
}

function StageCell({ row, positions }: { row: TaskRow; positions: readonly string[] }) {
  const tone = statusTone(row.view);
  const progress = new Map(stageStates(row.stages, row.view.task).map(stage => [stage.name, stage]));

  return (
    <>
      <span className="segments">
        {positions.map(name => {
          const stage = progress.get(name);

          return stage === undefined ? (
            <i key={name} className="segment segment-skipped" />
          ) : (
            <StageSegment key={name} {...stage} tone={tone} />
          );
        })}
      </span>
      {row.view.task.stage}
    </>
  );
}

function AgentCell({ row }: { row: TaskRow }) {
  const { persona } = row;
  if (row.view.task.status !== 'running' || row.view.stale || persona === undefined) {
    return <span className="muted">-</span>;
  }
  const runner = persona.model === undefined ? persona.runner : `${persona.runner}, ${persona.model}`;

  return (
    <>
      <span className="persona">{persona.persona}</span> <span className="muted">{runner}</span>
    </>
  );
}

function orMuted(text: string) {
  return text === '-' ? <span className="muted">-</span> : text;
}

function taskColumns(positions: readonly string[], now: Date, onSelect: (taskId: string) => void) {
  return helper.columns([
    helper.display({
      id: 'needs-you',
      header: '',
      cell: ({ row }) =>
        row.original.view.needsYou ? (
          <span className="bang" aria-label="needs you">
            !
          </span>
        ) : null,
    }),
    helper.display({
      id: 'id',
      header: 'ID',
      cell: ({ row }) => (
        <button
          type="button"
          className="row-button id"
          data-row-button={row.original.view.task.id}
          onClick={() => {
            onSelect(row.original.view.task.id);
          }}
        >
          {row.original.view.task.id}
        </button>
      ),
    }),
    helper.display({ id: 'size', header: 'Size', cell: ({ row }) => orMuted(sizeLabel(row.original.view)) }),
    helper.display({
      id: 'title',
      header: 'Title',
      cell: ({ row }) => <span className="sans">{row.original.view.task.title}</span>,
    }),
    helper.display({
      id: 'stage',
      header: 'Stage',
      cell: ({ row }) => <StageCell row={row.original} positions={positions} />,
    }),
    helper.display({ id: 'status', header: 'Status', cell: ({ row }) => <StatusPill view={row.original.view} /> }),
    helper.display({ id: 'agent', header: 'Agent', cell: ({ row }) => <AgentCell row={row.original} /> }),
    helper.display({
      id: 'in-stage',
      header: 'In stage',
      cell: ({ row }) => orMuted(inStageText(row.original.view, row.original.stages, now)),
    }),
    helper.display({ id: 'loops', header: 'Loops', cell: ({ row }) => orMuted(loopsText(row.original.view)) }),
    helper.display({
      id: 'pr',
      header: 'PR',
      cell: ({ row }) => {
        const pullRequest = row.original.pullRequest;
        if (pullRequest === undefined) {
          return <span className="muted">-</span>;
        }

        return (
          <a href={pullRequest.url} target="_blank" rel="noopener noreferrer">
            #{pullRequest.number}
          </a>
        );
      },
    }),
  ]);
}

export interface TaskTableProps {
  /** Workflow stage names, in order; they take the first positions of the Stage column. */
  stages: readonly string[];
  rows: readonly TaskRow[];
  selectedId: string | undefined;
  onSelect: (taskId: string) => void;
  now: Date;
}

/** Every task row; clicking a row opens its detail. */
export function TaskTable({ stages, rows, selectedId, onSelect, now }: TaskTableProps) {
  const positions = useMemo(() => stagePositions(stages, rows), [stages, rows]);
  const columns = useMemo(() => taskColumns(positions, now, onSelect), [positions, now, onSelect]);
  const data = useMemo(() => [...rows], [rows]);
  const table = useTable({ features, columns, data, getRowId: row => row.view.task.id });

  return (
    <div className="table-scroll">
      <table className="mono">
        <thead>
          {table.getHeaderGroups().map(group => (
            <tr key={group.id}>
              {group.headers.map(header => (
                <th key={header.id} scope="col">
                  {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map(row => (
            <tr
              key={row.id}
              data-task-id={row.id}
              className={row.id === selectedId ? 'selected' : undefined}
              onClick={() => {
                onSelect(row.id);
              }}
            >
              {row.getAllCells().map(cell => (
                <td key={cell.id}>
                  <table.FlexRender cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
