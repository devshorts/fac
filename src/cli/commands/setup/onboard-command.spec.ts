import { afterEach, describe, expect, it } from 'vitest';

import type { DriverHarness } from '../../../testing/driver-harness.js';

import { OnboardingFixture } from '../../../testing/onboarding-fixture.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { buildProgram } from '../../program.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

/** An onboarding harness plus a CLI context over its app. */
class OnboardCli {
  readonly h = OnboardingFixture.harness();
  readonly context = new RecordingCliContext(this.h.app);

  constructor() {
    harnesses.push(this.h);
  }

  async run(...args: string[]): Promise<string> {
    await buildProgram(this.context).parseAsync(args, { from: 'user' });

    return this.context.out.join('\n');
  }
}

describe('fac onboard', () => {
  it('starts an onboard task and names fac logs', async () => {
    const cli = new OnboardCli();

    const output = await cli.run('onboard');

    const [task] = cli.h.store.list();
    expect(task).toMatchObject({ kind: 'onboard', stage: 'scan' });

    expect(output).toBe(
      [
        `Created onboarding task ${task?.id} on ${task?.branch}.`,
        `Driver started; watch with \`fac\` or \`fac logs ${task?.id} -f\`.`,
      ].join('\n')
    );

    expect(cli.h.starter.started).toEqual([task?.id]);
  });

  it('queues the task held under --no-start, so a later fac new does not start it', async () => {
    const cli = new OnboardCli();

    const output = await cli.run('onboard', '--no-start');
    await cli.run('new', 'Add dark mode');

    const [task] = cli.h.store.list();

    expect(output).toBe(
      [
        `Created onboarding task ${task?.id} on ${task?.branch}.`,
        `Queued at position 1, held; run \`fac queue release ${task?.id}\` or \`fac resume ${task?.id}\` to start it.`,
      ].join('\n')
    );

    expect(cli.h.starter.started).not.toContain(task?.id);
    expect(cli.h.store.load(task?.id ?? '').hold).toEqual({ source: 'cli' });
  });

  it('has a description and examples in its help', async () => {
    let text = '';
    const program = buildProgram(new OnboardCli().context).configureOutput({ writeOut: chunk => (text += chunk) });

    await program.parseAsync(['help', 'onboard'], { from: 'user' });

    expect(text).toContain('Usage: fac onboard');
    expect(text).toContain('Start an onboard task');
    expect(text).toContain('$ fac onboard --no-start');
  });
});
