import type { PickedStage, StagePickerControl } from '../tui/stage-picker/use-stage-picker.js';

/** Records what the key handlers ask of the stage picker; `picked` is the stage it claims to highlight. */
export class RecordingStagePicker implements StagePickerControl {
  closes = 0;
  readonly moves: (-1 | 1)[] = [];
  readonly opened: { taskId: string; stages: readonly string[] }[] = [];
  readonly picked: PickedStage | undefined;
  readonly prompt = undefined;

  constructor(picked?: PickedStage) {
    this.picked = picked;
  }

  readonly close = (): void => {
    this.closes += 1;
  };

  readonly moveHighlight = (delta: -1 | 1): void => {
    this.moves.push(delta);
  };

  readonly open = (taskId: string, stages: readonly string[]): void => {
    this.opened.push({ taskId, stages });
  };
}
