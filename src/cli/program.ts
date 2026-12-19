import { Command } from 'commander';

import type { CliContext } from './cli-context.js';

import { FactoryError } from '../engine/errors.js';
import { KeybindingsFile } from '../tui/keybindings-file.js';
import { UserConfigFile } from '../tui/user-config-file.js';
import {
  addOptions,
  type CommandSpec,
  type ExampleSpec,
  formatExamples,
  Invocation,
  registerCommand,
} from './command-spec.js';
import { helpCommand } from './commands/help-command.js';
import { inspectCommands } from './commands/inspect/inspect-commands.js';
import { internalCommands } from './commands/internal-commands.js';
import { evalsCommand } from './commands/setup/evals-command.js';
import { everydayCommands } from './commands/tasks/everyday-commands.js';
import {
  createTaskFromLinear,
  LINEAR_OPTIONS,
  rejectBeforeCommand,
  requireLinear,
} from './commands/tasks/linear-option.js';
import { queueCommand } from './commands/tasks/queue-commands.js';
import { steeringCommands } from './commands/tasks/steering-commands.js';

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
  { run: 'fac --linear ENG-123', explain: 'Queue a task from a Linear ticket; needs LINEAR_API_KEY' },
  {
    run: 'fac --linear ENG-123 --size small --after T-008 --parent T-007',
    explain: 'Schedule and size it as fac new does',
  },
  { run: 'fac --linear ENG-123 --hold', explain: 'Queue it held until you release it; --no-start does the same' },
  { run: 'fac --linear ENG-123 --brainstorm', explain: 'Hold it for a talk with its agent at the brainstorm stop' },
  { run: 'fac queue', explain: 'List unstarted tasks in the order fac will start them' },
  { run: 'fac help new', explain: 'Help and examples for one command' },
];

export function allCommandSpecs(context: CliContext): CommandSpec[] {
  return [
    ...everydayCommands(context),
    ...steeringCommands(context),
    queueCommand(context),
    ...inspectCommands(context),
    evalsCommand(context),
    ...internalCommands(context),
  ];
}

async function openDashboard(context: CliContext): Promise<void> {
  const keyBindings = new KeybindingsFile(context.userConfig.keybindingsFile).load();
  const { editMode } = new UserConfigFile(context.userConfig.configFile).load();
  const app = await context.openApp();
  app.pruneDoneTasks();
  await context.launchTui(app, { startedFromQueue: app.startQueued(), keyBindings, editMode });
}

export function buildProgram(context: CliContext): Command {
  const program = new Command('fac')
    .description('A per-repo software factory: agents take a task from idea to merged PR while you steer.')
    .helpOption('-h, --help', 'Show help for fac or a command')
    .helpCommand(false)
    .showHelpAfterError('(run `fac help` for usage)');

  addOptions(program, LINEAR_OPTIONS);

  program.hook('preSubcommand', (_program, command) => {
    rejectBeforeCommand(Invocation.of(program), command.name());
  });

  program.allowExcessArguments(true).action(async () => {
    const [unknown] = program.args;
    if (unknown !== undefined) {
      throw new FactoryError(`Unknown command "${unknown}". Run \`fac help\` for the list of commands.`);
    }
    const invocation = Invocation.of(program);
    if (invocation.isGiven('linear')) {
      await createTaskFromLinear(context, invocation);

      return;
    }
    requireLinear(invocation);
    await openDashboard(context);
  });

  program.addHelpText('after', `${HOW_IT_WORKS}${formatExamples(ROOT_EXAMPLES)}`);

  for (const spec of [...allCommandSpecs(context), helpCommand(program)]) {
    registerCommand(program, spec);
  }

  // Options after a command name are the command's own, as in `fac new X --hold`. Set once the commands exist, because
  // they would inherit it.
  program.enablePositionalOptions();

  return program;
}
