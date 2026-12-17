import type { CSSProperties } from 'react';

import type { RunRecord } from '../../src/tasks/task-state.js';
import type { RunExplanation } from '../../src/views/run-explanations.js';

import { HoverTooltip } from './hover-tooltip.js';
import {
  OUTCOME_LABELS,
  runTooltipLines,
  skipTooltipLine,
  type TimedRunRecord,
  type TooltipLine,
} from './run-tooltip-text.js';

function TooltipLines({ title, lines }: { title: string; lines: readonly TooltipLine[] }) {
  return (
    <>
      <div className="title">{title}</div>
      {lines.map(({ label, text }, index) => (
        <div key={index} className="tooltip-line">
          {label !== undefined && <span className="muted">{label}: </span>}
          {text}
        </div>
      ))}
    </>
  );
}

export interface RunSegmentProps {
  /** Such as "build run 3". */
  name: string;
  timed: TimedRunRecord;
  explanation: RunExplanation;
  className: string;
  style: CSSProperties;
}

/** A bar segment that tells what its run did and why. */
export function RunSegment({ name, timed, explanation, className, style }: RunSegmentProps) {
  const title = `${name}, ${OUTCOME_LABELS[explanation.outcome]}`;

  return (
    <HoverTooltip
      label={title}
      className={className}
      style={style}
      content={<TooltipLines title={title} lines={runTooltipLines(timed, explanation)} />}
    />
  );
}

export interface ExplainedSkip {
  readonly run: RunRecord;
  readonly explanation: RunExplanation;
}

/** A stage's time that tells when and why the stage was skipped; a skipped run has no segment of its own. */
export function SkippedStageTime({
  stage,
  time,
  skips,
}: {
  stage: string;
  time: string;
  skips: readonly ExplainedSkip[];
}) {
  const lines = skips.map(({ run, explanation }) => skipTooltipLine(run, explanation));

  return (
    <HoverTooltip className="skipped-time" content={<TooltipLines title={`${stage}, skipped`} lines={lines} />}>
      {time}
    </HoverTooltip>
  );
}
