import type { ReactNode } from 'react';

import type { RunRecord } from '../../src/tasks/task-state.js';
import type { RunExplanations } from '../../src/views/run-explanations.js';
import type { StageAgentTiming, StageTimeline, StageTiming } from '../../src/views/stage-timeline.js';
import type { Tone } from './task-row-view.js';

import { runAgentLabel } from '../../src/tasks/run-agent.js';
import { formatDuration } from '../../src/views/duration-label.js';
import {
  agentSegments,
  type BarSegment,
  type BarTone,
  currentStageDetail,
  isStillCounting,
  runSegments,
  stageRemark,
  STILL_COUNTING,
  timelineSummary,
} from '../../src/views/stage-bars.js';
import { costLabel } from '../../src/views/task-stats.js';
import { DetailCard } from './detail-card.js';
import { type ExplainedSkip, RunSegment, SkippedStageTime } from './run-tooltip.js';

const TITLE = 'Stage times';
const NO_TIME = '-';
const COLUMN_COUNT = 5;

const LEGEND: readonly { readonly tones: readonly BarTone[]; readonly label: string }[] = [
  { tones: ['greenDark', 'green'], label: 'one shade per run' },
  { tones: ['yellow'], label: 'after a send-back' },
  { tones: ['cyan'], label: 'running' },
];

/** The task's runs, with what each did and why. */
interface RunRecords {
  readonly runs: readonly RunRecord[];
  readonly explanations: RunExplanations;
}

interface BarProps {
  readonly segments: readonly BarSegment[];
  readonly wallMs: number | undefined;
  /** Of the stage that fills the column. */
  readonly longestMs: number;
}

function barWidth({ wallMs = 0, longestMs }: Pick<BarProps, 'longestMs' | 'wallMs'>): string {
  return `${(wallMs / longestMs) * 100}%`;
}

function AgentBar({ segments, ...scale }: BarProps) {
  if (segments.length === 0) {
    return null;
  }

  return (
    <span className="stage-bar" aria-hidden="true" style={{ width: barWidth(scale) }}>
      {segments.map(({ ms, tone }, index) => (
        <span key={index} className={`fill-${tone}`} style={{ flexGrow: ms }} />
      ))}
    </span>
  );
}

/** One focusable segment per run. */
function RunBar({ stage, records, longestMs }: { stage: StageTiming; records: RunRecords; longestMs: number }) {
  const segments = runSegments(stage.runs);
  if (segments.length === 0) {
    return null;
  }

  return (
    <span className="stage-bar" style={{ width: barWidth({ wallMs: stage.wallMs, longestMs }) }}>
      {segments.map(({ ms, tone, runId }, index) => {
        const shape = { className: `fill-${tone}`, style: { flexGrow: ms } };
        const run = records.runs.find(candidate => candidate.runId === runId);
        const timing = stage.runs.find(candidate => candidate.runId === runId);
        const explanation = runId === undefined ? undefined : records.explanations[runId];
        if (run === undefined || timing === undefined || explanation === undefined) {
          return <span key={index} {...shape} />;
        }
        const name = `${stage.stage} run ${index + 1}${run.kind === 'setup' ? ' (setup)' : ''}`;

        return (
          <RunSegment
            key={index}
            name={name}
            timed={{ run, durationMs: timing.durationMs }}
            explanation={explanation}
            {...shape}
          />
        );
      })}
    </span>
  );
}

function explainedSkips(stage: string, { runs, explanations }: RunRecords): ExplainedSkip[] {
  return runs.flatMap(run => {
    const explanation = explanations[run.runId];

    return run.stage === stage && explanation?.outcome === 'skipped' ? [{ run, explanation }] : [];
  });
}

interface TimeCellProps {
  wallMs: number | undefined;
  tone: string;
  /** Shows the time, e.g. with a tooltip; absent: as plain text. */
  children?: (time: string) => ReactNode;
}

function TimeCell({ wallMs, tone, children = time => time }: TimeCellProps) {
  return (
    <span role="cell" className={`stage-time ${wallMs === undefined ? 'muted' : tone}`}>
      {children(wallMs === undefined ? NO_TIME : formatDuration(wallMs))}
    </span>
  );
}

function CostCell({ stage, tone }: { stage: StageTiming; tone: string }) {
  const { costUsd } = stage.usage;

  return (
    <span role="cell" className={`stage-cost ${costUsd === undefined ? 'muted' : tone}`}>
      {costLabel(costUsd)}
      {isStillCounting(stage) && STILL_COUNTING}
    </span>
  );
}

interface StageRowProps {
  stage: StageTiming;
  tone: Tone;
  longestMs: number;
  records: RunRecords;
}

function StageRow({ stage, tone, longestMs, records }: StageRowProps) {
  const isCurrent = stage.state === 'current';
  const currentTone = `stage-current text-${tone}`;
  const valueTone = isCurrent ? currentTone : '';
  const skips = explainedSkips(stage.stage, records);

  return (
    <div className="stage-row" role="row" aria-current={isCurrent ? 'step' : undefined}>
      <span role="cell" className={`stage-name ${isCurrent ? currentTone : `stage-${stage.state}`}`}>
        {stage.stage}
      </span>
      <TimeCell wallMs={stage.wallMs} tone={valueTone}>
        {time => (skips.length === 0 ? time : <SkippedStageTime stage={stage.stage} time={time} skips={skips} />)}
      </TimeCell>
      <CostCell stage={stage} tone={valueTone} />
      <span role="cell" className="stage-runs">
        <RunBar stage={stage} records={records} longestMs={longestMs} />
      </span>
      <span role="cell" className="stage-remark muted">
        {stageRemark(stage)}
      </span>
    </div>
  );
}

function AgentRow({ agent, longestMs }: { agent: StageAgentTiming; longestMs: number }) {
  return (
    <div className="stage-row" role="row">
      <span role="cell" className="stage-name stage-agent persona">
        {runAgentLabel(agent)}
      </span>
      <TimeCell wallMs={agent.wallMs} tone="" />
      <span role="cell" className="stage-cost" />
      <span role="cell" className="stage-runs">
        <AgentBar segments={agentSegments(agent)} wallMs={agent.wallMs} longestMs={longestMs} />
      </span>
      <span role="cell" className={`stage-remark agent-state-${agent.state}`}>
        {agent.state}
      </span>
    </div>
  );
}

function StageRows({ stage, tone, longestMs, records }: StageRowProps) {
  const detail = currentStageDetail(stage);

  return (
    <>
      <StageRow stage={stage} tone={tone} longestMs={longestMs} records={records} />
      {detail !== undefined && (
        <div className="stage-row" role="row">
          <span role="cell" aria-colspan={COLUMN_COUNT} className="stage-detail muted">
            {detail}
          </span>
        </div>
      )}
      {stage.agents.map(agent => (
        <AgentRow key={runAgentLabel(agent)} agent={agent} longestMs={longestMs} />
      ))}
    </>
  );
}

function ColumnHeaders() {
  return (
    <div className="visually-hidden" role="row">
      <span role="columnheader">Stage</span>
      <span role="columnheader">Time</span>
      <span role="columnheader" className="stage-cost">
        Cost
      </span>
      <span role="columnheader">Runs</span>
      <span role="columnheader">Notes</span>
    </div>
  );
}

function Legend() {
  return (
    <div className="stage-legend muted">
      {LEGEND.map(({ tones, label }) => (
        <span key={label}>
          <span className="swatches" aria-hidden="true">
            {tones.map(tone => (
              <span key={tone} className={`fill-${tone}`} />
            ))}
          </span>
          {label}
        </span>
      ))}
    </div>
  );
}

export interface StageTimesCardProps {
  timeline: StageTimeline;
  /** The task's runs, as in its state. */
  runs: readonly RunRecord[];
  explanations: RunExplanations;
  /** Color of the current stage's name; the value `statusTone(view)` gives the stage strip. */
  tone: Tone;
}

/** Where the task's time went: a row per stage with a bar that has one segment per run, all on one scale. */
export function StageTimesCard({ timeline, runs, explanations, tone }: StageTimesCardProps) {
  const { stages } = timeline;
  const longestMs = Math.max(1, ...stages.map(({ wallMs }) => wallMs ?? 0));
  const hasRun = stages.some(({ wallMs }) => wallMs !== undefined);

  return (
    <div className="stage-times-card">
      <DetailCard title={TITLE} subtitle={timelineSummary(timeline)} empty={undefined}>
        <div className="stage-times mono" role="table" aria-label={TITLE}>
          <ColumnHeaders />
          {stages.map(stage => (
            <StageRows
              key={stage.stage}
              stage={stage}
              tone={tone}
              longestMs={longestMs}
              records={{ runs, explanations }}
            />
          ))}
        </div>
        {hasRun && <Legend />}
      </DetailCard>
    </div>
  );
}
