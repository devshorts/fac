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

describe('fac pause', () => {
  it('records the source and reason, and the driver writes them into the note', async () => {
    const h = builderRepo();
    const task = h.newTask();
    const context = new RecordingCliContext(h.app);

    await buildProgram(context).parseAsync(['pause', task.id, '--source', 'skill', '--reason', 'waits for T-011'], {
      from: 'user',
    });
    const rested = await h.drive(task.id);

    expect(h.store.readInbox(task.id, 0).events).toEqual([
      expect.objectContaining({ type: 'pause', source: 'skill', reason: 'waits for T-011' }),
    ]);
    expect(rested.note).toBe('paused by skill: waits for T-011');
  });

  it('records cli as the source by default', async () => {
    const h = builderRepo();
    const task = h.newTask();

    await buildProgram(new RecordingCliContext(h.app)).parseAsync(['pause', task.id], { from: 'user' });

    expect(h.store.readInbox(task.id, 0).events).toEqual([expect.objectContaining({ type: 'pause', source: 'cli' })]);
  });
});
