import type { FeatureDeps, KeyFeature } from '../key-feature.js';
import type { StagePickerControl } from './use-stage-picker.js';

import { resumableStages } from '../../engine/workflow/resume-stage.js';
import { missingStageMessage } from '../../engine/workflow/stage-lookup.js';
import { configForTask } from '../../engine/workflow/task-workflow.js';
import { RESUMABLE_STATUSES } from '../../tasks/task-state.js';
import { withStartOutcome } from '../../views/start-outcome.js';
import { pressedKey, requireSelected } from '../key-feature.js';
import { type KeyScope, TASK_KEY_SCOPES } from '../key-scopes.js';

export type StagePickerAction = 'resume-from' | 'stage-cancel' | 'stage-next' | 'stage-prev' | 'stage-resume';

type Deps = FeatureDeps<StagePickerAction>;

const STAGE_PICK: readonly KeyScope[] = ['stage-pick'];

function openPicker(deps: Deps, picker: StagePickerControl): void {
  const { task } = requireSelected(deps);
  if (!RESUMABLE_STATUSES.has(task.status)) {
    const key = pressedKey(deps, 'resume-from');
    deps.controls.notify(`${task.id} is ${task.status}; ${key} resumes only a paused, blocked or failed task.`);

    return;
  }
  const stages = resumableStages(configForTask(deps.app.config, task).workflow, task);
  if (stages.length === 0) {
    deps.controls.notify(missingStageMessage(task.stage));

    return;
  }
  picker.open(task.id, stages);
}

/** Closes the picker before resuming so a thrown error still leaves the dashboard usable. */
function resumeFromPicked(deps: Deps, picker: StagePickerControl): void {
  const { picked } = picker;
  if (picked === undefined) {
    throw new Error('No stage picked.');
  }
  picker.close();
  const outcome = deps.app.resume(picked.taskId, { from: picked.stage });
  deps.controls.notify(withStartOutcome(`Resumed ${picked.taskId} from ${picked.stage}.`, outcome));
}

function cancelPick(deps: Deps, picker: StagePickerControl): void {
  picker.close();
  deps.controls.notify('Cancelled.');
}

/** The one-row picker that resumes a task from an earlier stage, and the key that opens it. */
export const STAGE_PICKER_KEYS: KeyFeature<StagePickerAction, StagePickerControl> = {
  bindings: [
    {
      action: 'resume-from',
      scopes: TASK_KEY_SCOPES,
      keys: ['b'],
      description: 'Resume a paused/blocked/failed task from an earlier stage',
      helpSection: 'task-actions',
    },
    {
      action: 'stage-prev',
      scopes: STAGE_PICK,
      keys: ['left', 'h'],
      description: 'Highlight the previous stage',
      footer: { label: 'stage', actions: ['stage-prev', 'stage-next'] },
      helpSection: 'stage-pick',
    },
    {
      action: 'stage-next',
      scopes: STAGE_PICK,
      keys: ['right', 'l'],
      description: 'Highlight the next stage',
      helpSection: 'stage-pick',
    },
    {
      action: 'stage-resume',
      scopes: STAGE_PICK,
      keys: ['enter'],
      description: 'Resume the task from the highlighted stage',
      footer: { label: 'resume' },
      helpSection: 'stage-pick',
    },
    {
      action: 'stage-cancel',
      scopes: STAGE_PICK,
      keys: ['esc'],
      description: 'Cancel and leave the task unchanged',
      footer: { label: 'cancel' },
      helpSection: 'stage-pick',
    },
  ],
  helpSections: [{ id: 'stage-pick', heading: 'In the stage picker' }],
  changesTasks: {
    'resume-from': false,
    'stage-prev': false,
    'stage-next': false,
    'stage-resume': true,
    'stage-cancel': false,
  },
  handlers: (deps, picker) => ({
    'resume-from': () => {
      openPicker(deps, picker);
    },
    'stage-prev': () => {
      picker.moveHighlight(-1);
    },
    'stage-next': () => {
      picker.moveHighlight(1);
    },
    'stage-resume': () => {
      resumeFromPicked(deps, picker);
    },
    'stage-cancel': () => {
      cancelPick(deps, picker);
    },
  }),
};
