import { afterEach, describe, expect, it } from 'vitest';

import { DriverHarness } from '../testing/driver-harness.js';
import { RecordingCliContext } from '../testing/recording-cli-context.js';
import { buildProgram } from './program.js';

const harnesses: DriverHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach((created) => created.dispose());
});

function builderRepo(): DriverHarness {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'build', description: 'Build', persona: 'builder', gate: 'human' }] },
    personas: [{ name: 'builder', description: 'Builds', prompt: 'You build.' }],
  });
  harnesses.push(h);
  return h;
}

describe('fac open', () => {
  it('prints the session name and resumes the session under that name', async () => {
    const h = builderRepo();
    const task = h.newTask();
    h.runner.enqueue({ turns: [{ text: 'Built.' }] });
    await h.drive(task.id);
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['open', task.id], { from: 'user' });

    expect(context.out).toEqual(['Opening fac T-001 build (builder)']);
    expect(context.interactive.map((target) => target.argv)).toEqual([
      ['fake-agent', '--resume', 'fake-session-1', '--name', 'fac T-001 build (builder)'],
    ]);
    expect(context.exitCodes).toEqual([0]);
  });
});
