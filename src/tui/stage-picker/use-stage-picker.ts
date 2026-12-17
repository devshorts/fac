import { useState } from 'react';

import type { FeaturePrompt } from '../key-feature.js';

import { clampIndex } from '../clamp.js';
import { span, type StyledLine } from '../text/styled-text.js';
import { clipSpans } from '../text/word-wrap.js';

/** The stage highlighted in the stage picker. */
export interface PickedStage {
  readonly taskId: string;
  readonly stage: string;
}

export interface StagePickerControl {
  /** Undefined while the picker is closed. */
  readonly picked: PickedStage | undefined;
  /** The "Resume <id> from:" row; undefined while the picker is closed. */
  readonly prompt: FeaturePrompt | undefined;
  /** Opens the picker with the highlight on the last stage (the current one). */
  readonly open: (taskId: string, stages: readonly string[]) => void;
  /** Moves the highlight one stage left (-1) or right (+1); it stops at both ends. */
  readonly moveHighlight: (delta: -1 | 1) => void;
  readonly close: () => void;
}

/** stages is taken when the picker opens, so the row never changes under the highlight. */
interface OpenPicker {
  readonly taskId: string;
  readonly stages: readonly string[];
  readonly index: number;
}

function pickedStage({ taskId, stages, index }: OpenPicker): PickedStage | undefined {
  const stage = stages[index];

  return stage === undefined ? undefined : { taskId, stage };
}

function stagePickLine(picker: OpenPicker, width: number): StyledLine {
  const stages = picker.stages.flatMap((stage, index) => [
    span('  ', 'text'),
    index === picker.index ? span(stage, 'ink', { background: 'cyan' }) : span(stage, 'cyan'),
  ]);

  return { spans: clipSpans([span(`Resume ${picker.taskId} from:`, 'cyan', { bold: true }), ...stages], width) };
}

function stagePickPrompt(picker: OpenPicker): FeaturePrompt {
  return { kind: 'feature-prompt', scope: 'stage-pick', line: width => stagePickLine(picker, width) };
}

/** Owns the open stage picker: the task, its stages and the highlighted one. */
export function useStagePicker(): StagePickerControl {
  const [picker, setPicker] = useState<OpenPicker | undefined>();

  return {
    picked: picker === undefined ? undefined : pickedStage(picker),
    prompt: picker === undefined ? undefined : stagePickPrompt(picker),
    open: (taskId, stages) => {
      setPicker({ taskId, stages, index: stages.length - 1 });
    },
    moveHighlight: delta => {
      setPicker(current => current && { ...current, index: clampIndex(current.index + delta, current.stages.length) });
    },
    close: () => {
      setPicker(undefined);
    },
  };
}
