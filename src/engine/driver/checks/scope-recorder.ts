import { isDeepStrictEqual } from 'node:util';

import type { TaskState } from '../../../tasks/task-state.js';
import type { TaskRecord } from '../driver-task-record.js';

import {
  isCommandStage,
  isHookStage,
  isPersonaGroupStage,
  isPersonaStage,
  type Stage,
  type Workflow,
} from '../../../config/schema.js';
import { unreviewedScopeError } from '../../../config/scopes/scope-file.js';
import { NO_SCOPES, type TaskScopes, type TouchedScopes } from './task-scopes.js';

/** Works out the scopes a task touches at the start of a stage and keeps their folders in its state. */
export class ScopeRecorder {
  constructor(
    private readonly scopes: Pick<TaskScopes, 'touchedBy'>,
    private readonly workflow: Workflow
  ) {}

  async refresh(stage: Stage, record: TaskRecord): Promise<TouchedScopes> {
    const runsWork = isPersonaStage(stage) || isPersonaGroupStage(stage) || isCommandStage(stage) || isHookStage(stage);
    if (!runsWork || record.state.kind !== 'change') {
      return NO_SCOPES;
    }

    const touched = await this.scopes.touchedBy(record.state);
    const unreviewed = unreviewedScopeError(this.workflow, touched.scopes);
    if (unreviewed !== undefined) {
      throw unreviewed;
    }

    const folders = touched.scopes.map(scope => scope.folder);
    if (!isDeepStrictEqual(folders, record.state.scopes ?? [])) {
      record.update(task => withScopes(task, folders));
    }

    return touched;
  }
}

function withScopes({ scopes: _before, ...task }: TaskState, folders: string[]): TaskState {
  return folders.length === 0 ? task : { ...task, scopes: folders };
}
