import { describe, expect, it } from 'vitest';

import { WorkflowSchema } from '../config/schema.js';
import { SizedWorkflow } from '../testing/sized-workflow.js';
import { taskStageStrip } from './task-stages.js';

describe('taskStageStrip', () => {
  const workflow = WorkflowSchema.parse(SizedWorkflow.input());

  it('keeps every stage for a large task', () => {
    expect(taskStageStrip(workflow, { size: { value: 'large', source: 'given' } })).toEqual([...SizedWorkflow.STAGES]);
  });

  it('drops the stages whose sizes exclude a small task', () => {
    const strip = taskStageStrip(workflow, { size: { value: 'small', source: 'given' } });

    expect(strip).not.toContain('plan');
    expect(strip).not.toContain('plan-review');
    expect(strip).toContain('intake');
    expect(strip).toContain('build');
  });

  it('keeps every stage for an unsized task', () => {
    expect(taskStageStrip(workflow, {})).toEqual([...SizedWorkflow.STAGES]);
  });
});
