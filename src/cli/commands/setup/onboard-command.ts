import type { CliContext } from '../../cli-context.js';
import type { CommandSpec } from '../../command-spec.js';

import { newTaskNextLine } from '../../output/new-task-next-line.js';

export function onboardCommand(context: CliContext): CommandSpec {
  return {
    name: 'onboard',
    description:
      'Start an onboard task: read this repo, trial its checks, and draft context, persona notes and factory.yaml values for your review',
    group: 'Everyday',
    options: [
      { flags: '--no-start', description: 'Queue the task held; start it with fac queue release or fac resume' },
    ],
    examples: [
      {
        run: 'fac onboard',
        explain: 'Tune .factory/ to this repo; run it again later and drafts start from your edits',
      },
      { run: 'fac onboard --no-start', explain: 'Queue the task held until you release it' },
    ],
    action: invocation => startOnboardingFromCli(context, { held: !invocation.flag('start') }),
  };
}

/** Creates the onboard task, queued held when held, and prints the task line and where it waits or runs. */
export async function startOnboardingFromCli(context: CliContext, options: { held: boolean }): Promise<void> {
  const app = await context.openApp();
  const result = app.startOnboarding(options.held ? { hold: { source: 'cli' } } : {});
  context.io.out(`Created onboarding task ${result.task.id} on ${result.task.branch}.`);
  context.io.out(newTaskNextLine(app, result));
}
