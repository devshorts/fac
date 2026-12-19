import type { NewTaskInput } from '../../../engine/engine-contracts.js';
import type { CliContext } from '../../cli-context.js';
import type { CommandSpec, Invocation, OptionSpec } from '../../command-spec.js';

import { type TaskSize, TaskSizeSchema } from '../../../config/schema.js';
import { FactoryError } from '../../../engine/errors.js';
import { NEW_TASK_EXAMPLE } from '../../../tasks/task-title.js';
import { untilStopMessage } from '../../../views/brainstorm-text.js';
import { newTaskNextLine } from '../../output/new-task-next-line.js';

/** The options that decide when a new task starts and holds, what it belongs to and which stages it runs. */
export const SCHEDULING_OPTIONS: readonly OptionSpec[] = [
  {
    flags: '--size <size>',
    description: 'small, medium or large; decides which stages run and overrides the size intake picks',
  },
  { flags: '--after <id>', description: 'Start only after this task is done; repeat for more', repeatable: true },
  {
    flags: '--parent <id>',
    description: 'Record the task this one is a part of; it does not wait for that task',
  },
  { flags: '--hold', description: 'Same as --no-start' },
  { flags: '--no-start', description: 'Queue the task held; start it with fac queue release or fac resume' },
  {
    flags: '--brainstorm',
    description: "Hold the task for a talk with its agent once it reaches the workflow's brainstorm stop",
  },
];

export function newCommand(context: CliContext): CommandSpec {
  return {
    name: 'new',
    description: 'Create a task (branch + worktree) and queue it; it starts when a slot is free',
    group: 'Everyday',
    arguments: [
      {
        syntax: '[text...]',
        description: 'What the task should do, saved as brief.md; fac takes the title from its first line',
      },
    ],
    options: [
      { flags: '--brief-file <path>', description: 'Read the brief from a file instead of the text' },
      ...SCHEDULING_OPTIONS,
    ],
    examples: [
      { run: NEW_TASK_EXAMPLE, explain: 'Create a task from one line; it starts when a slot is free' },
      {
        run: 'fac new "Fix login timeout\nSessions expire after 5 min; should be 30"',
        explain: 'Give the intake persona more to work with; the first line becomes the title',
      },
      { run: 'fac new --brief-file notes/billing.md', explain: 'Use a written brief' },
      { run: 'fac new Fix typo in README --size small', explain: 'Skip planning and design for a tiny change' },
      { run: 'fac new Add export --after T-008 --after T-009', explain: 'Start only once T-008 and T-009 are done' },
      {
        run: 'fac new Add export API --parent T-008 --after T-009',
        explain: 'Create a part of T-008 that starts once T-009 is done',
      },
      { run: 'fac new Spike --hold', explain: 'Queue the task held until you release it' },
      { run: 'fac new Spike: search index --no-start', explain: 'Same as --hold' },
      {
        run: 'fac new Rework billing --brainstorm',
        explain: 'Settle the approach with the agent before any more work happens',
      },
    ],
    action: invocation => createTaskFromCli(context, invocation, () => ({ brief: readBrief(context, invocation) })),
  };
}

type TaskContent = Pick<NewTaskInput, 'brief' | 'ticket' | 'title'>;

/** Queues a task with the SCHEDULING_OPTIONS of `invocation` and prints where it stands. */
export async function createTaskFromCli(
  context: CliContext,
  invocation: Invocation,
  readContent: () => Promise<TaskContent> | TaskContent
): Promise<void> {
  const size = readSize(invocation);
  const app = await context.openApp();
  const held = invocation.flag('hold') || !invocation.flag('start');
  const brainstorm = invocation.flag('brainstorm');
  const parent = invocation.optionText('parent');

  const result = app.newTask({
    ...(await readContent()),
    after: invocation.optionList('after'),
    size,
    ...(held ? { hold: { source: 'cli' as const } } : {}),
    ...(brainstorm ? { brainstorm } : {}),
    ...(parent === undefined ? {} : { parent }),
  });

  const { task } = result;
  const sized = size === undefined ? '' : `, size ${size}`;
  context.io.out(`Created ${task.id} on ${task.branch} at stage ${task.stage}${sized}.`);
  if (brainstorm) {
    context.io.out(untilStopMessage(task.id));
  }
  context.io.out(newTaskNextLine(app, result));
}

function readSize(invocation: Invocation): TaskSize | undefined {
  const raw = invocation.optionText('size');
  if (raw === undefined) {
    return undefined;
  }
  const parsed = TaskSizeSchema.safeParse(raw);
  if (!parsed.success) {
    throw new FactoryError(`--size must be small, medium or large, not "${raw}"`);
  }

  return parsed.data;
}

function readBrief(context: CliContext, invocation: Invocation): string {
  const text = invocation.optionalText(0) ?? '';
  const file = invocation.optionText('briefFile');
  if (text !== '' && file !== undefined) {
    throw new FactoryError('Pass the brief as text or with --brief-file; both were given.');
  }
  if (file !== undefined) {
    return context.readFile(file);
  }
  if (text.trim() === '') {
    throw new FactoryError(`fac new needs the brief, e.g. ${NEW_TASK_EXAMPLE}`);
  }

  return text;
}
