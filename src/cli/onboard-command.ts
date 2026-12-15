import type { CliContext } from './cli-context.js';
import type { CommandSpec } from './command-spec.js';
import { driverStartLine } from './driver-start-line.js';

export function onboardCommand(context: CliContext): CommandSpec {
  return {
    name: 'onboard',
    description:
      'Start an onboard task: read this repo, trial its checks, and draft context, persona notes and factory.yaml values for your review',
    group: 'Everyday',
    options: [{ flags: '--no-start', description: 'Create the task without starting a driver; start it later with fac resume' }],
    examples: [
      { run: 'fac onboard', explain: 'Tune .factory/ to this repo; run it again later and drafts start from your edits' },
      { run: 'fac onboard --no-start', explain: 'Create the task and worktree without running any stage' },
    ],
    action: (invocation) => startOnboardingFromCli(context, { start: invocation.flag('start') }),
  };
}

/** Creates the onboard task, starting its driver when start, and prints the task and driver lines. */
export async function startOnboardingFromCli(context: CliContext, options: { start: boolean }): Promise<void> {
  const app = await context.openApp();
  const task = app.startOnboarding({ start: options.start });
  context.io.out(`Created onboarding task ${task.id} on ${task.branch}.`);
  context.io.out(driverStartLine(task.id, options.start));
}
