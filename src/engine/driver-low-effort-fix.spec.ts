import { describe, expect, it, onTestFinished } from 'vitest';

import type { RunRequest } from '../runners/runner.js';
import type { RunRecord, TaskState } from '../tasks/task-state.js';
import type { DriverHarness } from '../testing/driver-harness.js';
import type { ScriptedRun } from '../testing/fake-runner.js';

import { ConflictFixScenario, type ConflictFixScenarioOptions } from '../testing/conflict-fix-scenario.js';
import { requiredValue } from '../testing/required-value.js';
import { type TastingOptions, TastingWorkflow } from '../testing/tasting-workflow.js';

const { cook, serve, tasteRound } = TastingWorkflow;

const DEFAULT = { model: 'opus', effort: undefined };
const LOW = { model: 'sonnet', effort: 'low' };
const PERSONA = { model: 'opus', lowEffort: { model: 'sonnet', effort: 'low' } };

const FAILED_TASTE = { salt: { verdict: 'FAIL' } } as const;

function modelOf({ model, effort }: Pick<RunRecord, 'effort' | 'model'>) {
  return { model, effort };
}

/** What the runner got for each run of the chef. */
function cookRequests(h: DriverHarness) {
  return h.runner.runs
    .map(run => run.request)
    .filter(({ systemPrompt }) => systemPrompt.includes('You cook.'))
    .map(modelOf);
}

function recordedRuns(task: TaskState, stage: string) {
  return task.runs.filter(run => run.stage === stage && run.kind === 'persona').map(modelOf);
}

/** Drives a new task whose chef has a lowEffort block, with `runs` after the first cook. */
async function driveTasting(options: TastingOptions, ...runs: ScriptedRun[]) {
  const h = TastingWorkflow.harness({ chef: PERSONA, ...options });
  h.runner.enqueue(cook(), ...runs);
  const task = await h.drive(h.newTask().id);

  return { h, task };
}

describe('TaskDriver low-effort fix of a failure', () => {
  it('runs the first cook on the default model and the fix on low effort, and records both', async () => {
    const { h, task } = await driveTasting({}, ...tasteRound(FAILED_TASTE), cook(), ...tasteRound(), serve());

    expect(task.status).toBe('done');
    expect(cookRequests(h)).toEqual([DEFAULT, LOW]);
    expect(recordedRuns(task, 'cook')).toEqual([DEFAULT, LOW]);
    expect(h.task(task.id).runs.find(run => run.stage === 'cook')).not.toHaveProperty('effort');
  });

  it('falls back to the default model when the low-effort fix fails too, and counts both send-backs', async () => {
    const { h, task } = await driveTasting(
      { taste: { maxLoops: 2 } },
      ...tasteRound(FAILED_TASTE),
      cook(),
      ...tasteRound(FAILED_TASTE),
      cook(),
      ...tasteRound(),
      serve()
    );

    expect(cookRequests(h)).toEqual([DEFAULT, LOW, DEFAULT]);
    expect(task).toMatchObject({ status: 'done', loops: { taste: 2 }, cycles: 2 });
  });

  it.each<{ name: string; options: TastingOptions }>([
    { name: 'without a lowEffort block', options: { chef: { model: 'opus' } } },
    { name: 'with fixWith: default', options: { cook: { fixWith: 'default' } } },
    { name: 'with fixWith.failure: default', options: { cook: { fixWith: { failure: 'default' } } } },
  ])('fixes on the default model $name', async ({ options }) => {
    const { h } = await driveTasting(options, ...tasteRound(FAILED_TASTE), cook(), ...tasteRound(), serve());

    expect(cookRequests(h)).toEqual([DEFAULT, DEFAULT]);
  });

  it('keeps a crashed fix on low effort after a resume', async () => {
    const { h, task } = await driveTasting({}, ...tasteRound(FAILED_TASTE), { ...cook(), exitCode: 2 });
    expect(task).toMatchObject({ status: 'failed', stage: 'cook' });

    h.app.resume(task.id);
    h.runner.enqueue(cook(), ...tasteRound(), serve());
    await h.drive(task.id);

    expect(cookRequests(h)).toEqual([DEFAULT, LOW, LOW]);
  });

  it('answers a message that arrives at the end of a fix on low effort', async () => {
    const h = TastingWorkflow.harness({ chef: PERSONA });
    const { id } = h.newTask();

    const fix: ScriptedRun = {
      ...cook(),
      after: () => {
        h.append(id, { type: 'message', text: 'less salt', at: h.at() });
      },
    };

    h.runner.enqueue(cook(), ...tasteRound(FAILED_TASTE), fix, cook(), ...tasteRound(), serve());
    await h.drive(id);

    expect(h.runner.runs.filter(run => run.request.firstMessage === 'less salt')).toHaveLength(1);
    expect(cookRequests(h)).toEqual([DEFAULT, LOW, LOW]);
  });
});

/** Fails the first time it runs for a task. */
const FAILS_ONCE = 'test -e "$FAC_TASK_DIR/plated" || { touch "$FAC_TASK_DIR/plated"; exit 1; }';

function runsOf(task: TaskState, persona: string) {
  return task.runs.filter(run => run.persona === persona).map(modelOf);
}

describe('TaskDriver low-effort fix of a stage with a personas list', () => {
  it('reruns each persona on its own lowEffort block, and one without a block on its own model', async () => {
    const { task } = await driveTasting(
      {
        plate: { run: FAILS_ONCE, onFail: 'taste' },
        personas: {
          salt: PERSONA,
          heat: { model: 'opus', lowEffort: { model: 'haiku', effort: 'medium' } },
          sour: { model: 'opus' },
        },
      },
      ...tasteRound(),
      ...tasteRound(),
      serve()
    );

    expect(task).toMatchObject({ status: 'done', loops: { plate: 1 } });
    expect(runsOf(task, 'salt')).toEqual([DEFAULT, LOW]);
    expect(runsOf(task, 'heat')).toEqual([DEFAULT, { model: 'haiku', effort: 'medium' }]);
    expect(runsOf(task, 'sour')).toEqual([DEFAULT, DEFAULT]);
  });
});

/** Drives a task that conflicts at pr once, and returns the requests of its first build and of the conflict fix. */
async function driveConflict(options: ConflictFixScenarioOptions): Promise<[first: RunRequest, fix: RunRequest]> {
  const scenario = ConflictFixScenario.create(options);
  onTestFinished(() => scenario.dispose());
  scenario.scriptPrConflict(scenario.conflictFix(), ...scenario.passing('ci'));

  const done = await scenario.drive();

  expect(done.status).toBe('done');

  const [first, fix] = scenario.harness.runner.runs
    .map(run => run.request)
    .filter(({ systemPrompt }) => systemPrompt.includes('You run build.'));

  return [requiredValue(first, 'first build'), requiredValue(fix, 'conflict fix')];
}

/** Everything the persona controls about a run besides its model and effort. */
function controls({ systemPrompt, permissions, allowedTools, addDirs, checkCommand }: RunRequest) {
  return { systemPrompt, permissions, allowedTools, addDirs, checkCommand };
}

function fileLines({ firstMessage }: RunRequest): string[] {
  return firstMessage.split('\n').filter(line => /brief\.md|build-notes\.md/.test(line));
}

describe('TaskDriver low-effort fix of a rebase conflict', () => {
  it('changes only the model and effort of the build', async () => {
    const [first, fix] = await driveConflict({
      builder: { ...PERSONA, permissions: 'full', allowedTools: ['WebFetch'], reads: ['brief.md', 'build-notes.md'] },
    });

    expect([first, fix].map(modelOf)).toEqual([DEFAULT, LOW]);
    expect(controls(fix)).toEqual(controls(first));
    expect(fix.allowedTools).toEqual(['WebFetch']);
    expect(fileLines(first)).toHaveLength(2);
    expect(fileLines(fix)).toEqual(fileLines(first));
  });

  it.each([
    { name: 'on low effort when only failures use the default model', fixWith: { failure: 'default' }, model: LOW },
    { name: 'on the default model with fixWith: default', fixWith: 'default', model: DEFAULT },
  ] as const)('fixes $name', async ({ fixWith, model }) => {
    const [, fix] = await driveConflict({ builder: PERSONA, build: { fixWith } });

    expect(modelOf(fix)).toEqual(model);
  });
});
