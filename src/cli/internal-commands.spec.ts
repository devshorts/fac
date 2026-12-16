import { afterEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { RecordingCliContext } from '../testing/recording-cli-context.js';
import { buildProgram } from './program.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

function harness(): DriverHarness {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'build', description: 'Build', persona: 'builder' }] },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });

  harnesses.push(h);

  return h;
}

async function prBody(h: DriverHarness, id: string): Promise<RecordingCliContext> {
  const context = new RecordingCliContext(h.app);
  await buildProgram(context).parseAsync(['pr-body', id], { from: 'user' });

  return context;
}

describe('fac pr-body', () => {
  it('prints the body for a task', async () => {
    const h = harness();
    const task = h.newTask();

    const context = await prBody(h, task.id);

    expect(context.out).toEqual([
      'Let users log in.\n\nTask T-001: the full plan lives in the task folder, .factory/tasks/T-001/.',
    ]);
  });

  it('prints pr-description.md and the artifact link when the task has them', async () => {
    const h = harness();
    const task = h.newTask();
    h.store.writeTaskFile(task.id, 'pr-description.md', 'We add login.\n');
    h.app.recordArtifact(task.id, 'https://claude.ai/artifact/abc');

    const context = await prBody(h, task.id);

    expect(context.out).toEqual([
      'We add login.\n\n## Artifacts\n\n- https://claude.ai/artifact/abc\n\n' +
        'Task T-001: the full plan lives in the task folder, .factory/tasks/T-001/.',
    ]);
  });

  it('fails for an unknown task', async () => {
    const h = harness();

    await expect(prBody(h, 'T-404')).rejects.toThrow(new FactoryError('No task T-404'));
  });
});
