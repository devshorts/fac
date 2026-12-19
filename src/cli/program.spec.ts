import type { Command } from 'commander';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { TuiLaunch } from '../tui/launch-tui.js';
import type { CliContext } from './cli-context.js';

import { FactoryError } from '../engine/errors.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { UserConfigPaths } from '../paths/user-config-paths.js';
import { FakeFactoryApp, taskView } from '../testing/fake-factory-app.js';
import { KeybindingsFileFixture } from '../testing/keybindings-file-fixture.js';
import { ManualTimerScheduler } from '../testing/manual-timer-scheduler.js';
import { HELP_GROUPS } from './command-spec.js';
import { allCommandSpecs, buildProgram } from './program.js';

const unusedContext: CliContext = {
  io: { out: () => undefined, err: () => undefined, isOutClosed: () => false, isTerminal: false },
  cwd: '/not-used',
  openApp: () => Promise.reject(new Error('not used')),
  initRepo: () => {
    throw new Error('not used');
  },
  linearTickets: { read: () => Promise.reject(new Error('not used')) },
  launchTui: () => Promise.reject(new Error('not used')),
  userConfig: new UserConfigPaths('/not-used'),
  runInteractive: () => 0,
  runGit: () => Promise.reject(new Error('not used')),
  runShell: () => Promise.reject(new Error('not used')),
  readFile: () => '',
  writeFile: () => '',
  timers: new ManualTimerScheduler(),
  exit: () => undefined,
  web: {
    pid: 0,
    assetsDir: '',
    get env(): never {
      throw new Error('not used');
    },
    isPidAlive: () => false,
    openUrl: () => {
      throw new Error('not used');
    },
    untilStopped: () => Promise.reject(new Error('not used')),
  },
};

function helpOf(command: Command): string {
  let text = '';
  command.configureOutput({ writeOut: chunk => (text += chunk) });
  command.outputHelp();

  return text;
}

function examplesBlock(help: string): string {
  return help.slice(help.indexOf('Examples:'));
}

/** Every command below `command`, depth first. */
function descendants(command: Command): Command[] {
  return command.commands.flatMap(child => [child, ...descendants(child)]);
}

function pathOf(command: Command): string {
  const parent = command.parent;

  return parent?.parent ? `${pathOf(parent)} ${command.name()}` : command.name();
}

describe('fac help', () => {
  const program = buildProgram(unusedContext);
  const commands = program.commands;

  it('registers every command spec', () => {
    const names = commands.map(command => command.name());

    expect(names).toEqual([...allCommandSpecs(unusedContext).map(spec => spec.name), 'help']);
  });

  it('prints help for the named command', async () => {
    let text = '';
    const helpProgram = buildProgram(unusedContext).configureOutput({ writeOut: chunk => (text += chunk) });

    await helpProgram.parseAsync(['help', 'new'], { from: 'user' });

    expect(text).toContain('Usage: fac new');
    expect(text).toContain('Examples:');
  });

  it('fac new help documents --parent', async () => {
    let text = '';
    const helpProgram = buildProgram(unusedContext).configureOutput({ writeOut: chunk => (text += chunk) });

    await helpProgram.parseAsync(['help', 'new'], { from: 'user' });

    expect(text).toMatch(/--parent <id>\s+Record the task this one is a part of/);
    expect(examplesBlock(text)).toContain('fac new Add export API --parent T-008 --after T-009');
  });

  it('prints stats help with its argument, --json and examples', async () => {
    let text = '';
    const helpProgram = buildProgram(unusedContext).configureOutput({ writeOut: chunk => (text += chunk) });

    await helpProgram.parseAsync(['help', 'stats'], { from: 'user' });

    expect(text).toContain('Usage: fac stats [options] [id]');
    expect(text).toContain('Show wall time, tokens, cost, runs, loops and models per stage');
    expect(text).toContain('--json');
    expect(text).toContain('Examples:');
    expect(text.match(/\$ fac stats/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it('fac resume help documents --from', () => {
    const resume = commands.find(command => command.name() === 'resume');
    if (resume === undefined) {
      throw new Error('resume is not registered');
    }

    const help = helpOf(resume);

    expect(help).toContain('--from <stage>');
    expect(examplesBlock(help)).toContain('fac resume T-003 --from build');
  });

  it('fac status help documents --sort', () => {
    const status = commands.find(command => command.name() === 'status');
    if (status === undefined) {
      throw new Error('status is not registered');
    }

    const help = helpOf(status);

    expect(help).toContain('--sort <key>');
    expect(examplesBlock(help)).toContain('fac status --sort status');
  });

  it('prints rename help with examples', async () => {
    let text = '';
    const helpProgram = buildProgram(unusedContext).configureOutput({ writeOut: chunk => (text += chunk) });

    await helpProgram.parseAsync(['help', 'rename'], { from: 'user' });

    expect(text).toContain('Usage: fac rename [options] <id> <title...>');
    expect(text).toContain("Change a task's title");
    expect(examplesBlock(text).match(/\$ fac rename/g)).toHaveLength(2);
  });

  it('prints graph help with its options and examples, and lists graph under Inspect', async () => {
    let text = '';
    const helpProgram = buildProgram(unusedContext).configureOutput({ writeOut: chunk => (text += chunk) });

    await helpProgram.parseAsync(['help', 'graph'], { from: 'user' });

    for (const flag of ['--size <size>', '--svg [file]', '--task <id>', '--json']) {
      expect(text).toContain(flag);
    }
    expect(text).toContain('Examples:');
    const rootHelp = helpOf(program);

    expect(rootHelp.slice(rootHelp.indexOf('Inspect:'), rootHelp.indexOf('Internal:'))).toMatch(
      /^\s+graph \[options\]/m
    );
  });

  it('lists publish-boards under Internal', () => {
    const rootHelp = helpOf(program);

    expect(rootHelp.slice(rootHelp.indexOf('Internal:'))).toMatch(/^\s+publish-boards <id>/m);
  });

  it('prints the overview for help with no command', async () => {
    let text = '';
    const helpProgram = buildProgram(unusedContext).configureOutput({ writeOut: chunk => (text += chunk) });

    await helpProgram.parseAsync(['help'], { from: 'user' });

    expect(text).toContain('How it works:');
  });

  it('rejects help for an unknown command', async () => {
    const helpProgram = buildProgram(unusedContext);

    await expect(helpProgram.parseAsync(['help', 'bogus'], { from: 'user' })).rejects.toThrow(FactoryError);
  });

  it.each([program, ...descendants(program)].map(command => [pathOf(command), command] as const))(
    '%s has a description, described arguments and options, and examples that use every option',
    (_name, command) => {
      const help = helpOf(command);

      expect(command.description().length).toBeGreaterThan(0);
      expect(help).toContain('Examples:');

      for (const argument of command.registeredArguments) {
        expect(argument.description.length, `${argument.name()} has no description`).toBeGreaterThan(0);
      }

      for (const option of command.options.filter(({ hidden }) => !hidden)) {
        expect(option.description.length, `${option.flags} has no description`).toBeGreaterThan(0);

        expect(examplesBlock(help), `no example uses ${option.flags}`).toContain(
          option.short ?? option.long ?? option.flags
        );
      }
    }
  );

  it('shows --linear and its options in the root help, but not the refused brief options', () => {
    const help = helpOf(program);

    expect(help).toMatch(/--linear <ticket>\s+Create a task from a Linear ticket/);
    expect(help).toMatch(/--hold\s+With --linear:/);
    expect(help).not.toContain('--brief');
  });

  it('groups top-level help and explains how fac works', () => {
    const help = helpOf(program);

    for (const group of HELP_GROUPS) {
      expect(help).toContain(`${group}:`);
    }
    expect(help).toContain('How it works:');
    expect(help).toContain('help [command...]');
    expect(help).toContain('Examples:');
  });
});

describe('fac with no command', () => {
  let keybindings: KeybindingsFileFixture;

  beforeEach(() => {
    keybindings = KeybindingsFileFixture.missing();
  });

  afterEach(() => {
    keybindings.dispose();
  });

  /** Runs `fac` over one queued task, adding what it starts and launches to `calls`. Resolves to what it launched. */
  async function runFac(calls: string[]): Promise<TuiLaunch> {
    let launched: TuiLaunch | undefined;
    const app = new FakeFactoryApp(new FactoryPaths('/repo'), [taskView('T-001', { status: 'ready' })]);

    app.pruneDoneTasks.mockImplementation(() => {
      calls.push('pruneDoneTasks');

      return [];
    });

    app.startQueued.mockImplementation(() => {
      calls.push('startQueued');

      return ['T-001'];
    });

    const context: CliContext = {
      ...unusedContext,
      userConfig: keybindings.paths,
      openApp: () => Promise.resolve(app),
      launchTui: (_opened, launch) => {
        launched = launch;
        const { startedFromQueue, keyBindings } = launch;
        calls.push(`launchTui ${startedFromQueue.join(',')}`, `approve ${keyBindings.keyText('approve', 'dashboard')}`);

        return Promise.resolve();
      },
    };

    await buildProgram(context).parseAsync([], { from: 'user' });
    if (launched === undefined) {
      throw new Error('fac launched nothing');
    }

    return launched;
  }

  it('prunes done tasks, then starts eligible queued tasks before it opens the dashboard', async () => {
    const calls: string[] = [];

    await runFac(calls);

    expect(calls).toEqual(['pruneDoneTasks', 'startQueued', 'launchTui T-001', 'approve a']);
  });

  it("opens the dashboard with the user's keys", async () => {
    keybindings.write('dashboard: {approve: [ctrl+g]}');
    const calls: string[] = [];

    await runFac(calls);

    expect(calls).toContain('approve ctrl+g');
  });

  it('starts no queued task and opens nothing when keybindings.yml is invalid', async () => {
    keybindings.write('dashboard: {approve: [foo]}');
    const calls: string[] = [];

    await expect(runFac(calls)).rejects.toThrow('dashboard.approve[0]: unknown key "foo"');
    expect(calls).toEqual([]);
  });

  it("opens the dashboard with the user's edit mode", async () => {
    keybindings.writeConfig('editMode: vim');

    expect(await runFac([])).toMatchObject({ editMode: 'vim' });
  });

  it('opens the dashboard with plain typing when there is no config.yaml', async () => {
    expect(await runFac([])).toMatchObject({ editMode: 'emacs' });
  });

  it('starts no queued task and opens nothing when config.yaml is invalid', async () => {
    keybindings.writeConfig('editMode: vi');
    const calls: string[] = [];

    await expect(runFac(calls)).rejects.toThrow(`${keybindings.paths.configFile} editMode: Invalid option`);
    expect(calls).toEqual([]);
  });
});

describe('queue help', () => {
  it('documents the queue subcommands and the new task and pause options', async () => {
    let text = '';
    const helpProgram = buildProgram(unusedContext).configureOutput({ writeOut: chunk => (text += chunk) });

    await helpProgram.parseAsync(['help', 'queue'], { from: 'user' });

    for (const name of ['move', 'after', 'hold', 'release']) {
      expect(text).toContain(name);
    }
  });

  it('prints help for a subcommand', async () => {
    let text = '';
    const helpProgram = buildProgram(unusedContext).configureOutput({ writeOut: chunk => (text += chunk) });

    await helpProgram.parseAsync(['help', 'queue', 'move'], { from: 'user' });

    expect(text).toContain('Usage: fac queue move [options] <id>');
    expect(text).toContain('--before <id>');
  });
});
