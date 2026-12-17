import { Command } from 'commander';

import type { CliContext } from './cli-context.js';

import { FactoryError } from '../engine/errors.js';
import { KeybindingsFile } from '../tui/keybindings-file.js';
import { UserConfigFile } from '../tui/user-config-file.js';
import { type CommandSpec, type ExampleSpec, formatExamples, registerCommand } from './command-spec.js';
import { everydayCommands } from './everyday-commands.js';
import { helpCommand } from './help-command.js';
import { inspectCommands } from './inspect-commands.js';
import { internalCommands } from './internal-commands.js';
import { queueCommand } from './queue-commands.js';
import { steeringCommands } from './steering-commands.js';

const HOW_IT_WORKS = `
How it works:
  Each task gets its own branch and git worktree under .factory/worktrees/. A background
  driver walks the task through the stages in .factory/factory.yaml (intake, plan, review,
  build, PR, CI, merge, ...). Each stage runs an agent persona or a shell command. The task
  stops at a gate when it needs you: read the files in .factory/tasks/<id>/, then approve
  or reply. Run \`fac\` with no command for the live dashboard.
`;

const ROOT_EXAMPLES: readonly ExampleSpec[] = [
  { run: 'fac', explain: 'Open the dashboard (press ? inside for keys)' },
  { run: 'fac init', explain: 'Set up .factory/ in this repo' },
  { run: 'fac new Add CSV export to reports', explain: 'Queue a task; it starts when a slot is free' },
  { run: 'fac queue', explain: 'List unstarted tasks in the order fac will start them' },
  { run: 'fac help new', explain: 'Help and examples for one command' },
];

export function allCommandSpecs(context: CliContext): CommandSpec[] {
  return [
    ...everydayCommands(context),
    ...steeringCommands(context),
    queueCommand(context),
    ...inspectCommands(context),
    ...internalCommands(context),
  ];
}

export function buildProgram(context: CliContext): Command {
  const program = new Command('fac')
    .description('A per-repo software factory: agents take a task from idea to merged PR while you steer.')
    .helpOption('-h, --help', 'Show help for fac or a command')
    .helpCommand(false)
    .showHelpAfterError('(run `fac help` for usage)');

  program.allowExcessArguments(true).action(async () => {
    const [unknown] = program.args;
    if (unknown !== undefined) {
      throw new FactoryError(`Unknown command "${unknown}". Run \`fac help\` for the list of commands.`);
    }
    const keyBindings = new KeybindingsFile(context.userConfig.keybindingsFile).load();
    const { editMode } = new UserConfigFile(context.userConfig.configFile).load();
    const app = await context.openApp();
    await context.launchTui(app, { startedFromQueue: app.startQueued(), keyBindings, editMode });
  });

  program.addHelpText('after', `${HOW_IT_WORKS}${formatExamples(ROOT_EXAMPLES)}`);

  for (const spec of [...allCommandSpecs(context), helpCommand(program)]) {
    registerCommand(program, spec);
  }

  return program;
}
