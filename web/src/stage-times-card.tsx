import type { StageAgentTiming, StageTimeline, StageTiming } from '../../src/views/stage-timeline.js';
import type { Tone } from './task-row-view.js';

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

const TITLE = 'Stage times';
const NO_TIME = '-';
/** The columns a screen reader finds; the bars are hidden from it. */
const COLUMN_COUNT = 4;

const LEGEND: readonly { readonly tones: readonly BarTone[]; readonly label: string }[] = [
  { tones: ['greenDark', 'green'], label: 'one shade per run' },
  { tones: ['yellow'], label: 'after a send-back' },
  { tones: ['cyan'], label: 'running' },
];

interface BarProps {
  readonly segments: readonly BarSegment[];
  readonly wallMs: number | undefined;
  /** Of the stage that fills the column. */
  readonly longestMs: number;
}

function Bar({ segments, wallMs = 0, longestMs }: BarProps) {
  if (segments.length === 0) {
    return null;
  }

  return (
    <span className="stage-bar" aria-hidden="true" style={{ width: `${(wallMs / longestMs) * 100}%` }}>
      {segments.map(({ ms, tone }, index) => (
        <span key={index} className={`fill-${tone}`} style={{ flexGrow: ms }} />
      ))}
    </span>
  );
}

function TimeCell({ wallMs, tone }: { wallMs: number | undefined; tone: string }) {
  return (
    <span role="cell" className={`stage-time ${wallMs === undefined ? 'muted' : tone}`}>
      {wallMs === undefined ? NO_TIME : formatDuration(wallMs)}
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

function StageRow({ stage, tone, longestMs }: { stage: StageTiming; tone: Tone; longestMs: number }) {
  const isCurrent = stage.state === 'current';
  const currentTone = `stage-current text-${tone}`;
  const valueTone = isCurrent ? currentTone : '';

  return (
    <div className="stage-row" role="row" aria-current={isCurrent ? 'step' : undefined}>
      <span role="cell" className={`stage-name ${isCurrent ? currentTone : `stage-${stage.state}`}`}>
        {stage.stage}
      </span>
      <TimeCell wallMs={stage.wallMs} tone={valueTone} />
      <CostCell stage={stage} tone={valueTone} />
      <Bar segments={runSegments(stage.runs)} wallMs={stage.wallMs} longestMs={longestMs} />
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
        {agent.persona}
      </span>
      <TimeCell wallMs={agent.wallMs} tone="" />
      <span role="cell" className="stage-cost" />
      <Bar segments={agentSegments(agent)} wallMs={agent.wallMs} longestMs={longestMs} />
      <span role="cell" className={`stage-remark agent-state-${agent.state}`}>
        {agent.state}
      </span>
    </div>
  );
}

function StageRows({ stage, tone, longestMs }: { stage: StageTiming; tone: Tone; longestMs: number }) {
  const detail = currentStageDetail(stage);

  return (
    <>
      <StageRow stage={stage} tone={tone} longestMs={longestMs} />
      {detail !== undefined && (
        <div className="stage-row" role="row">
          <span role="cell" aria-colspan={COLUMN_COUNT} className="stage-detail muted">
            {detail}
          </span>
        </div>
      )}
      {stage.agents.map(agent => (
        <AgentRow key={agent.persona} agent={agent} longestMs={longestMs} />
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
  /** Color of the current stage's name; the value `statusTone(view)` gives the stage strip. */
  tone: Tone;
}

/** Where the task's time went: a row per stage with a bar that has one segment per run, all on one scale. */
export function StageTimesCard({ timeline, tone }: StageTimesCardProps) {
  const { stages } = timeline;
  const longestMs = Math.max(1, ...stages.map(({ wallMs }) => wallMs ?? 0));
  const hasRun = stages.some(({ wallMs }) => wallMs !== undefined);

  return (
    <div className="stage-times-card">
      <DetailCard title={TITLE} subtitle={timelineSummary(timeline)} empty={undefined}>
        <div className="stage-times mono" role="table" aria-label={TITLE}>
          <ColumnHeaders />
          {stages.map(stage => (
            <StageRows key={stage.stage} stage={stage} tone={tone} longestMs={longestMs} />
          ))}
        </div>
        {hasRun && <Legend />}
      </DetailCard>
    </div>
  );
}
