import { describe, expect, it } from 'vitest';

import { MergeTurnScenario } from '../../../testing/merge-turn-scenario.js';
import { requiredValue } from '../../../testing/required-value.js';

const { personaRuns } = MergeTurnScenario;

/** Every test drives whole tasks through real fetches, rebases and merges, which outlasts the default timeout on a busy machine. */
const TIMEOUT_MS = 120_000;

const PASSES = 'true';
const STATUS_IS_OK = 'grep -qx ok status.txt || { echo "status is not ok"; exit 1; }';
const LIB_IS_THERE = 'if [ -e uses-lib.txt ] && [ ! -e lib.txt ]; then echo "lib.txt is missing"; exit 1; fi';

describe('TaskDriver merge on the current base', { timeout: TIMEOUT_MS }, () => {
  it('merges an approved task after the base moved, without another approval or review', async () => {
    const scenario = new MergeTurnScenario({ files: {}, check: PASSES });
    const { harness } = scenario;
    const task = await scenario.approvedTask('Task', { files: { 'task.txt': 'task\n' } });
    harness.repo.advanceOriginMain({ files: { 'other.txt': 'other\n' }, message: 'other' });

    const done = await harness.drive(task.id);

    expect(done.status).toBe('done');
    expect(scenario.checkLog()).toEqual(['start', 'end']);
    expect(['build', 'review', 'ci'].map(stage => personaRuns(done, stage))).toEqual([1, 2, 1]);
    expect(harness.app.inboxEvents(task.id).map(event => event.type)).toEqual(['approve']);
    expect(done.loops.merge).toBeUndefined();
    expect(done.conflictLoops.merge).toBe(0);
  });

  it('sends the second of two incompatible branches back to build with the check output', async () => {
    const scenario = new MergeTurnScenario({ files: { 'lib.txt': 'lib\n' }, check: LIB_IS_THERE });
    const { harness } = scenario;
    const first = await scenario.approvedTask('Remove lib', { remove: ['lib.txt'] });
    const second = await scenario.approvedTask('Use lib', { files: { 'uses-lib.txt': 'lib\n' } });

    const merged = await harness.drive(first.id);
    harness.runner.enqueue({ turns: [{ text: 'Crashed.' }], exitCode: 2 });
    const returned = await harness.drive(second.id);

    expect(merged.status).toBe('done');
    expect(scenario.mergedBranches()).toEqual([first.branch]);
    expect(returned).toMatchObject({ status: 'failed', stage: 'build', loops: { merge: 1 } });
    const feedback = requiredValue(harness.runner.runs.at(-1), 'builder run').request.firstMessage;
    expect(feedback).toContain('lib.txt is missing');
    expect(feedback).toContain(`merge check failed: ${second.branch} merged with origin/main`);
    expect(feedback).toContain(`merge ${first.branch}`);
  });

  it('merges three tasks that arrive together with one check at a time', async () => {
    const scenario = new MergeTurnScenario({ files: {}, check: PASSES });
    const first = await scenario.approvedTask('One', { files: { 'one.txt': '1\n' } });
    const second = await scenario.approvedTask('Two', { files: { 'two.txt': '2\n' } });
    const third = await scenario.approvedTask('Three', { files: { 'three.txt': '3\n' } });

    const tasks = await scenario.driveTogether([first, second, third]);

    expect(tasks.map(task => task.status)).toEqual(['done', 'done', 'done']);
    expect(scenario.originFiles()).toEqual(expect.arrayContaining(['one.txt', 'two.txt', 'three.txt']));
    expect(scenario.checkLog()).toEqual(['start', 'end', 'start', 'end']);
    expect(tasks.map(task => task.loops.merge)).toEqual([undefined, undefined, undefined]);
    expect(tasks.map(task => task.conflictLoops.merge)).toEqual([0, 0, 0]);
  });

  it('blocks at merge while the base fails on its own, and merges after the repair', async () => {
    const scenario = new MergeTurnScenario({ files: { 'status.txt': 'ok\n' }, check: STATUS_IS_OK });
    const { harness } = scenario;
    const task = await scenario.approvedTask('Task', { files: { 'task.txt': 'task\n' } });
    harness.repo.advanceOriginMain({ files: { 'status.txt': 'broken\n' }, message: 'break main' });

    const blocked = await harness.drive(task.id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'merge', loops: {} });

    expect(blocked.note).toMatch(
      /^origin\/main \([0-9a-f]+\) fails setup, vars\.mergeCheck or vars\.check on its own; repair it; fix it, then fac resume/
    );

    expect(scenario.mergedBranches()).toEqual([]);

    harness.repo.advanceOriginMain({ files: { 'status.txt': 'ok\n' }, message: 'repair main' });
    harness.app.resume(task.id);
    const done = await harness.drive(task.id);

    expect(done.status).toBe('done');
    expect(['build', 'review', 'ci'].map(stage => personaRuns(done, stage))).toEqual([1, 2, 1]);
  });

  it('merges the task that repairs a broken base', async () => {
    const scenario = new MergeTurnScenario({ files: { 'status.txt': 'broken\n' }, check: STATUS_IS_OK });
    const { harness } = scenario;
    const task = await scenario.approvedTask('Repair', { files: { 'status.txt': 'ok\n' } });
    harness.repo.advanceOriginMain({ files: { 'other.txt': 'other\n' }, message: 'other' });

    const done = await harness.drive(task.id);

    expect(done.status).toBe('done');
    expect(scenario.mergedBranches()).toEqual([task.branch]);
  });
});
