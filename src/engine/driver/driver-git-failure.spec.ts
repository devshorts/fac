import { describe, expect, it, onTestFinished } from 'vitest';

import type { WorkflowInput } from '../../testing/temp-repo.js';

import { buildProgram } from '../../cli/program.js';
import { BrokenGitSetup } from '../../testing/broken-git-setup.js';
import { BuiltCli } from '../../testing/built-cli.js';
import { CapturingCliContext } from '../../testing/capturing-cli-context.js';
import { DriverHarness } from '../../testing/driver-harness.js';
import { TastingWorkflow } from '../../testing/tasting-workflow.js';

const COMMIT = 'eval "$FAC_CLI"\' git -- commit --allow-empty -m work\'';
const HOOK_NOTE = 'git commit failed: lint found 2 problems; fix it, then fac resume T-001';

function builtCli(): BuiltCli {
  const cli = BuiltCli.build();

  onTestFinished(() => {
    cli.remove();
  });

  return cli;
}

/** build (persona writes report.md and gives a verdict) -> ship (runs `ship`, onFail build). */
function harness(input: { cli?: BuiltCli; ship?: string; setup?: string } = {}): DriverHarness {
  const workflow: WorkflowInput = {
    setup: input.setup,
    stages: [
      { name: 'build', description: 'Build', persona: 'builder' },
      { name: 'ship', description: 'Commit', run: input.ship ?? COMMIT, onFail: 'build' },
    ],
  };

  const builder = { name: 'builder', description: 'Builds', prompt: 'Build.', verdict: true, writes: ['report.md'] };
  const h = DriverHarness.create({ workflow, personas: [builder], cliArgv: input.cli?.argv });
  onTestFinished(() => h.dispose());

  return h;
}

function scriptBuild(h: DriverHarness): void {
  h.runner.enqueue({ turns: [{ text: 'Built.\nVERDICT: PASS', files: { 'report.md': 'done' } }] });
}

/** A harness whose task is built and whose commits a hook rejects. */
function harnessWithRejectingHook(): { h: DriverHarness; setup: BrokenGitSetup; taskId: string } {
  const h = harness({ cli: builtCli() });
  const setup = new BrokenGitSetup(h.repo);
  setup.rejectHook('pre-commit', 'lint found 2 problems');
  scriptBuild(h);

  return { h, setup, taskId: h.newTask().id };
}

describe('a git commit that fails in a command stage', () => {
  it.each([
    {
      cause: 'a rejecting hook',
      breakSetup: (setup: BrokenGitSetup) => {
        setup.rejectHook('pre-commit', 'lint found 2 problems');
      },
      error: 'lint found 2 problems',
    },
    {
      cause: 'a failing signing program',
      breakSetup: (setup: BrokenGitSetup) => {
        setup.failSigning();
      },
      error: 'error: gpg failed to sign the data',
    },
  ])('blocks on a failing commit after one attempt: $cause', async ({ breakSetup, error }) => {
    const h = harness({ cli: builtCli() });
    const setup = new BrokenGitSetup(h.repo);
    breakSetup(setup);
    scriptBuild(h);

    const blocked = await h.drive(h.newTask().id);

    expect(blocked).toMatchObject({ status: 'blocked', stage: 'ship', loops: {}, cycles: 0 });
    expect(blocked.note).toContain(`git commit failed: ${error}`);
    expect(blocked.note).toContain('; fix it, then fac resume T-001');
    expect(blocked.lastFailure?.context).toContain(error);
    expect(setup.attempts()).toBe(1);
  });

  it('shows the note in fac status', async () => {
    const { h, taskId } = harnessWithRejectingHook();
    await h.drive(taskId);
    const context = new CapturingCliContext(h.app);

    await buildProgram(context).parseAsync(['status', taskId], { from: 'user' });

    expect(context.output).toContain(HOOK_NOTE);
  });

  it('continues after the cause is fixed', async () => {
    const { h, setup, taskId } = harnessWithRejectingHook();
    await h.drive(taskId);
    setup.removeHooks();

    h.app.resume(taskId);
    const done = await h.drive(taskId);

    expect(done.status).toBe('done');
    expect(done.note).toBeUndefined();
    expect(done.runs.map(run => run.stage)).toEqual(['build', 'ship', 'ship']);
  });
});

describe('a BLOCKED line of a command', () => {
  it('blocks the task when setup prints it and fails', async () => {
    const h = harness({ setup: 'echo "BLOCKED: no registry token" >&2; exit 1' });

    const blocked = await h.drive(h.newTask().id);

    expect(blocked).toMatchObject({
      status: 'blocked',
      stage: 'build',
      note: 'no registry token; fix it, then fac resume T-001',
    });
  });

  it('is ignored when the command passes', async () => {
    const h = harness({ ship: 'echo "BLOCKED: not really"' });
    scriptBuild(h);

    const done = await h.drive(h.newTask().id);

    expect(done.status).toBe('done');
  });
});

describe('a BLOCKED line of an agent', () => {
  const STOPPED = 'I stopped.\nVERDICT: FAIL\nBLOCKED: git commit failed: lint found 2 problems';

  it('blocks when an agent ends with BLOCKED, before its verdict and its missing files', async () => {
    const h = harness();
    h.runner.enqueue({ turns: [{ text: STOPPED }] });

    const blocked = await h.drive(h.newTask().id);

    expect(blocked).toMatchObject({
      status: 'blocked',
      stage: 'build',
      note: HOOK_NOTE,
      lastFailure: { stage: 'build', context: STOPPED },
    });
  });

  it('ignores BLOCKED in an earlier turn', async () => {
    const h = harness({ ship: 'true' });
    const task = h.newTask();

    h.runner.enqueue({
      turns: [
        {
          text: STOPPED,
          during: () => {
            h.append(task.id, { type: 'message', text: 'the hook is fixed', at: h.at() });
          },
        },
        { text: 'Committed.\nVERDICT: PASS', files: { 'report.md': 'done' } },
      ],
    });

    const done = await h.drive(task.id);

    expect(done.status).toBe('done');
  });

  it('blocks a task at a stage with several personas once all have ended', async () => {
    const h = TastingWorkflow.harness();
    const round = TastingWorkflow.tasteRound({ salt: { signals: ['BLOCKED: git push failed'] } });
    h.runner.enqueue(TastingWorkflow.cook(), ...round);

    const blocked = await h.drive(h.newTask().id);

    expect(blocked).toMatchObject({
      status: 'blocked',
      stage: 'taste',
      note: 'git push failed; fix it, then fac resume T-001',
    });

    expect(TastingWorkflow.tasters(blocked)).toEqual(['salt', 'heat', 'sour']);
  });
});
