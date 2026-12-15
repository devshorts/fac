import fs from 'node:fs';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { RunRecord } from '../tasks/task-state.js';
import { ConflictFixScenario, type ConflictFixScenarioOptions } from '../testing/conflict-fix-scenario.js';
import { CONFLICT_INSTRUCTION } from './rebase-conflict.js';

const { personaRuns, runsAfterConflict } = ConflictFixScenario;

/** Each conflict loop runs a real fetch and rebase, so six of them outlast the default timeout on a busy machine. */
const CONFLICT_LOOPS_TIMEOUT_MS = 120_000;

let scenario: ConflictFixScenario;

/** Replaces the default scenario for a test that needs its own shared files. */
function useScenario(options: ConflictFixScenarioOptions): void {
  scenario.dispose();
  scenario = ConflictFixScenario.create(options);
}

beforeEach(() => {
  scenario = ConflictFixScenario.create();
});

afterEach(() => {
  scenario.dispose();
});

function stagesAndKinds(runs: RunRecord[]): [string, string][] {
  return runs.map((run) => [run.stage, run.kind]);
}

function skipReasons(runs: RunRecord[]): (string | undefined)[] {
  return runs.filter((run) => run.kind === 'skipped').map((run) => run.skipReason);
}

describe('TaskDriver conflict fix', () => {
  it('returns to pr after a pr conflict', async () => {
    scenario.advanceMain('other task');
    scenario.script(scenario.build(), ...scenario.passing('structure', 'review'), scenario.conflictFix(), ...scenario.passing('ci'));

    const done = await scenario.drive();

    expect(done.status).toBe('done');
    const after = runsAfterConflict(done, 'pr');
    expect(stagesAndKinds(after)).toEqual([
      ['build', 'persona'],
      ['structure', 'skipped'],
      ['review', 'skipped'],
      ['pr', 'command'],
      ['ci', 'persona'],
      ['merge', 'command'],
    ]);
    const reason = 'rebase conflict at "pr": only the conflict fix is new';
    expect(skipReasons(after)).toEqual([reason, reason]);
    expect(personaRuns(done, 'structure')).toBe(1);
    expect(personaRuns(done, 'review')).toBe(1);
    expect(done.conflictFix).toBeUndefined();
  });

  it('returns through pr and ci after a merge conflict', async () => {
    scenario.script(
      scenario.build(),
      ...scenario.passing('structure', 'review'),
      scenario.ciWhileMainAdvances('other task'),
      scenario.conflictFix(),
      ...scenario.passing('ci'),
    );

    const done = await scenario.drive();

    expect(done.status).toBe('done');
    const after = runsAfterConflict(done, 'merge');
    expect(after.filter((run) => run.kind !== 'skipped').map((run) => run.stage)).toEqual(['build', 'pr', 'ci', 'merge']);
    const reason = 'rebase conflict at "merge": only the conflict fix is new';
    expect(skipReasons(after)).toEqual([reason, reason]);
    expect(personaRuns(done, 'structure')).toBe(1);
    expect(personaRuns(done, 'review')).toBe(1);
  });

  it('blocks on the sixth pr conflict without another review', { timeout: CONFLICT_LOOPS_TIMEOUT_MS }, async () => {
    scenario.advanceMain('other task');
    const idleBuilds = Array.from({ length: 5 }, () => scenario.idleBuild());
    scenario.script(scenario.build(), ...scenario.passing('structure', 'review'), ...idleBuilds);

    const blocked = await scenario.drive();

    expect(blocked).toMatchObject({
      status: 'blocked',
      stage: 'pr',
      conflictLoops: { pr: 6 },
      note: 'rebase conflict persisted after 6 attempts; conflicting files: shared.txt',
    });
    expect(blocked.loops['pr']).toBeUndefined();
    expect(blocked.conflictFix).toBeUndefined();
    expect(['build', 'structure', 'review'].map((stage) => personaRuns(blocked, stage))).toEqual([6, 1, 1]);
    expect(scenario.harness.runner.remaining).toBe(0);
  });

  it('gives the builder the conflict report', async () => {
    scenario.advanceMain('other task');
    scenario.script(scenario.build(), ...scenario.passing('structure', 'review'), scenario.conflictFix(), ...scenario.passing('ci'));

    await scenario.drive();

    const feedback = scenario.harness.runner.runs[3]?.request.firstMessage;
    expect(feedback).toContain(CONFLICT_INSTRUCTION);
    expect(feedback).toContain('rebase conflict:');
    expect(feedback).toContain('shared.txt');
    expect(feedback).toContain('other task');
  });

  it('recognizes a conflict whose report is longer than the output tail', async () => {
    const sharedFiles = Array.from({ length: 25 }, (_, index) => `shared-${index}.txt`);
    useScenario({ sharedFiles });
    for (let commit = 1; commit <= 20; commit += 1) scenario.advanceMain(`other task ${commit}`);
    scenario.script(scenario.build(), ...scenario.passing('structure', 'review'), scenario.conflictFix(), ...scenario.passing('ci'));

    const done = await scenario.drive();

    expect(done.status).toBe('done');
    expect(done.loops['pr']).toBeUndefined();
    expect(['build', 'structure', 'review'].map((stage) => personaRuns(done, stage))).toEqual([2, 1, 1]);
    const feedback = scenario.harness.runner.runs[3]?.request.firstMessage ?? '';
    expect(feedback).toContain(CONFLICT_INSTRUCTION);
    expect(sharedFiles.filter((file) => !feedback.includes(file))).toEqual([]);
  }, 30_000);

  it('resumes a blocked task from build with the conflict report', async () => {
    useScenario({ prConflictLoops: 1 });
    scenario.advanceMain('other task');
    scenario.script(scenario.build(), ...scenario.passing('structure', 'review'), scenario.idleBuild());
    await scenario.drive();
    const { harness, taskId } = scenario;

    harness.app.resume(taskId, { from: 'build' });

    expect(harness.starter.started).toEqual([taskId]);
    expect(harness.store.readInbox(taskId, 0).events.at(-1)).toEqual({ type: 'resume', from: 'build', at: expect.any(String) });
    const lines = fs.readFileSync(harness.repo.paths.inboxFile(taskId), 'utf8').trim().split('\n');
    expect(lines.at(-1)).toMatch(/^{"type":"resume","from":"build","at":"[^"]+"}$/);

    scenario.script(scenario.idleBuild(), ...scenario.passing('structure', 'review'), scenario.idleBuild());
    const reblocked = await scenario.drive();

    const firstMessage = harness.runner.runs[4]?.request.firstMessage;
    expect(firstMessage).toContain('The "pr" stage failed');
    expect(firstMessage).toContain('rebase conflict:');
    expect(firstMessage).toContain('shared.txt');
    expect(reblocked).toMatchObject({ status: 'blocked', stage: 'pr', conflictLoops: { pr: 2 } });
    expect(harness.runner.remaining).toBe(0);
  });

  it('skips the reviews after a plain resume of a failed conflict fix', async () => {
    scenario.advanceMain('other task');
    scenario.script(scenario.build(), ...scenario.passing('structure', 'review'), scenario.crashedBuild());
    expect(await scenario.drive()).toMatchObject({ status: 'failed', stage: 'build' });

    scenario.harness.app.resume(scenario.taskId);
    scenario.script(scenario.conflictFix(), ...scenario.passing('ci'));
    const done = await scenario.drive();

    expect(done.status).toBe('done');
    expect(personaRuns(done, 'structure')).toBe(1);
    expect(personaRuns(done, 'review')).toBe(1);
  });

  it('runs the reviews after resume --from build', async () => {
    scenario.advanceMain('other task');
    scenario.script(scenario.build(), ...scenario.passing('structure', 'review'), scenario.crashedBuild());
    expect(await scenario.drive()).toMatchObject({ status: 'failed', stage: 'build' });

    scenario.harness.app.resume(scenario.taskId, { from: 'build' });
    scenario.script(scenario.conflictFix(), ...scenario.passing('structure', 'review', 'ci'));
    const done = await scenario.drive();

    expect(done.status).toBe('done');
    expect(personaRuns(done, 'structure')).toBe(2);
    expect(personaRuns(done, 'review')).toBe(2);
  });
});
