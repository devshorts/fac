import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import type { SizeCap } from '../../../config/schema.js';
import type { DriverHarness } from '../../../testing/driver-harness.js';

import { FactoryError } from '../../../engine/errors.js';
import { BOARDS_NOT_PUBLISHED, type GateQuestions, GateQuestionsSchema } from '../../../tasks/gate-questions.js';
import { anyString } from '../../../testing/asymmetric-matchers.js';
import { FORMATS_QUESTION, GateFixture, STORE_QUESTION } from '../../../testing/gate-fixture.js';
import { OnboardingFixture } from '../../../testing/onboarding-fixture.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { TastingWorkflow } from '../../../testing/tasting-workflow.js';
import { buildProgram } from '../../program.js';
import { formatGateQuestions } from './gate-commands.js';

const harnesses: DriverHarness[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));
});

/** A gate harness plus a CLI context over its app. */
class GateCli {
  readonly context: RecordingCliContext;
  readonly h: DriverHarness;

  constructor(options: { gateNote?: string; sizeCap?: SizeCap } = {}) {
    this.h = GateFixture.harness(options);
    this.context = new RecordingCliContext(this.h.app);
    harnesses.push(this.h);
  }

  async help(command: string): Promise<string> {
    let text = '';
    const program = buildProgram(this.context).configureOutput({ writeOut: chunk => (text += chunk) });
    await program.parseAsync(['help', command], { from: 'user' });

    return text;
  }

  inboxLines(taskId: string): number {
    return this.h.store.readInbox(taskId, 0).nextCursor;
  }

  output(): string {
    return this.context.out.join('\n');
  }

  async run(...args: string[]): Promise<void> {
    await buildProgram(this.context).parseAsync(args, { from: 'user' });
  }
}

async function rejection(promise: Promise<unknown>): Promise<FactoryError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof FactoryError) {
      return error;
    }
    throw error;
  }

  throw new Error('expected a FactoryError');
}

describe('fac questions', () => {
  it('names onboarding.md for an onboard gate with no questions', async () => {
    const h = OnboardingFixture.harness();
    harnesses.push(h);
    const context = new RecordingCliContext(h.app);
    const { task } = h.app.startOnboarding({ hold: { source: 'cli' } });
    const gate = { ...OnboardingFixture.gate(OnboardingFixture.proposal()), questions: [] };
    h.runner.enqueue(OnboardingFixture.scanRun(), OnboardingFixture.proposeRun({ gate }));
    await h.drive(task.id);

    await buildProgram(context).parseAsync(['questions', task.id], { from: 'user' });

    const output = context.out.join('\n');
    expect(output).toContain(`No questions to answer. Read onboarding.md in .factory/tasks/${task.id}/`);
    expect(output.indexOf('Proposed factory.yaml values')).toBeLessThan(output.indexOf('No questions to answer'));
    expect(output.indexOf('Proposed factory.yaml values')).toBeGreaterThan(output.indexOf('waits at "propose"'));
  });

  describe('at an onboard gate', () => {
    async function onboardGate(
      context?: (h: DriverHarness) => RecordingCliContext
    ): Promise<{ context: RecordingCliContext; taskId: string }> {
      const h = OnboardingFixture.harness();
      harnesses.push(h);
      fs.writeFileSync(path.join(h.repo.paths.factoryDir, 'context', 'repo.md'), '- same facts\n');
      fs.writeFileSync(path.join(h.repo.paths.personasDir, 'builder.local.md'), '- old note\n');
      const { task } = h.app.startOnboarding({ hold: { source: 'cli' } });

      const drafts = {
        'context/repo.md': '- same facts\n',
        'personas/builder.local.md': '- new note\n',
        'personas/ci-shepherd.local.md': '- CI is GitHub Actions\n',
      };

      h.runner.enqueue(OnboardingFixture.scanRun(), OnboardingFixture.proposeRun({ drafts }));
      await h.drive(task.id);

      return { context: context?.(h) ?? new RecordingCliContext(h.app), taskId: task.id };
    }

    async function questions(context: RecordingCliContext, ...args: string[]): Promise<string> {
      await buildProgram(context).parseAsync(['questions', ...args], { from: 'user' });

      return context.out.join('\n');
    }

    it('prints the proposal, the failed trial and one diff per changed draft before the hints', async () => {
      const { context, taskId } = await onboardGate();

      const output = await questions(context, taskId);

      expect(output).toMatch(/^ {2}baseBranch {2}main$/m);
      expect(output).toMatch(/^ {2}setup {7}pnpm install --frozen-lockfile$/m);
      expect(output).toMatch(/^ {2}check {7}sh scripts\/check-pass.sh$/m);
      expect(output).toMatch(/^ {2}deploy {6}\.\/scripts\/deploy.sh$/m);
      expect(output).toContain('Check trials: 1 passed, 1 failed (left out of check)');
      expect(output).toMatch(/^ {2}check-fail {2}sh scripts\/check-fail.sh {2}exit code 3: lint failed$/m);
      expect(output).toContain('Draft changes: 2 of 3 drafts differ from .factory/');
      expect(output).toContain('personas/builder.local.md (changed)');
      expect(output).toContain('+- new note');
      expect(output).toContain('personas/ci-shepherd.local.md (new)');
      expect(output).not.toContain('context/repo.md (');
      expect(output).not.toContain('\u001b[');
      expect(output.indexOf('Proposed factory.yaml values')).toBeGreaterThan(output.indexOf('3. '));
      expect(output.indexOf('Answer: fac answer')).toBeGreaterThan(output.indexOf('+- CI is GitHub Actions'));
    });

    it('colors the diffs on a terminal', async () => {
      const { context, taskId } = await onboardGate(h => new RecordingCliContext(h.app, { isTerminal: true }));

      expect(await questions(context, taskId)).toContain('\u001b[');
    });

    it('keeps --json bare GateQuestions', async () => {
      const { context, taskId } = await onboardGate();

      const json: unknown = JSON.parse(await questions(context, taskId, '--json'));

      expect(GateQuestionsSchema.parse(json)).toEqual(json);
    });
  });

  it('prints the summary, every question and option, and the answer hints', async () => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': GateFixture.validGateFile() });

    await cli.run('questions', task.id);

    const output = cli.output();
    expect(output).toContain(`${task.id} waits at "synthesize": Pick the session store and the export formats.`);
    expect(output).toContain(`1. ${STORE_QUESTION} [store, pick one]`);
    expect(output).toContain(`2. ${FORMATS_QUESTION} [formats, pick one or more]`);
    expect(output).toContain('   - Redis (Recommended): Already runs in staging.');
    expect(output).toContain('   - JSON: Keeps nested fields.');
    expect(output).toContain('   - Other: your own answer');
    expect(output).toContain(`Answer: fac answer ${task.id} --json '{"answers":{"store":"Redis"}}'`);
    expect(output).toContain(`Continue without answering: fac approve ${task.id}`);
  });

  it('prints JSON that parses with GateQuestionsSchema', async () => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': GateFixture.validGateFile() });

    await cli.run('questions', task.id, '--json');

    expect(GateQuestionsSchema.parse(JSON.parse(cli.output()))).toEqual(GateFixture.validGate());
  });

  it('prints option previews under their options and in --json', async () => {
    const url = 'https://claude.ai/design/p/9f2c41/row-menu';
    const table = '  ID  NAME\n  1   alpha\n\n';
    const gate = GateFixture.validGate();
    const [store, formats] = gate.questions;
    if (store?.options[1] === undefined || formats?.options[1] === undefined) {
      throw new Error('fixture has options');
    }
    store.options[1].preview = url;
    formats.options[1].preview = table;
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': JSON.stringify(gate) });

    await cli.run('questions', task.id);
    const text = cli.output();
    cli.context.out.length = 0;
    await cli.run('questions', task.id, '--json');

    expect(text).toContain(`   - Postgres: One store for everything.\n     ${url}\n   - Other: your own answer`);

    expect(text).toContain(
      '   - JSON: Keeps nested fields.\n       ID  NAME\n       1   alpha\n   - Other: your own answer'
    );

    expect(JSON.parse(cli.output())).toEqual(gate);
  });

  it('refuses a task that is not at a gate', async () => {
    const cli = new GateCli();
    const task = cli.h.newTask();

    const error = await rejection(cli.run('questions', task.id));

    expect(error.message).not.toContain('\n');
    expect(error.message).toContain('awaiting_gate');
  });

  it.each([
    ['missing', {}],
    ['invalid', { 'gate.json': '{"stage":"synthesize"}' }],
    ['for another stage', { 'gate.json': GateFixture.validGateFile('design') }],
  ])('points at the markdown when gate.json is %s', async (_name, files) => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, files);

    const error = await rejection(cli.run('questions', task.id));

    expect(error.message).not.toContain('\n');
    expect(error.message).toContain('Read questions.md in');
  });

  it('prints the stage gate note under the heading', async () => {
    const cli = new GateCli({ gateNote: 'Approving ships ${FAC_TASK_ID}.' });
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': GateFixture.validGateFile() });

    await cli.run('questions', task.id);

    expect(cli.output().split('\n')[1]).toBe(`Approving ships ${task.id}.`);
  });

  it('includes the gate note when gate.json is missing', async () => {
    const cli = new GateCli({ gateNote: 'Approving ships ${FAC_TASK_ID}.' });
    const task = await GateFixture.awaitingTask(cli.h, {});

    const error = await rejection(cli.run('questions', task.id));

    expect(error.message).not.toContain('\n');
    expect(error.message).toContain(`Approving ships ${task.id}.`);
  });

  describe('at a gate that fac held for a size cap', () => {
    const sizeCap = { file: 'questions.md', maxLines: 100 };
    const OVER = 'The planned size is 150 production lines; the cap is 100 production lines.';

    async function oversizedTask(cli: GateCli, extraFiles: Record<string, string>): Promise<string> {
      const task = await GateFixture.awaitingTask(cli.h, { ...extraFiles, 'questions.md': 'PLANNED_LINES: 150\n' });

      return task.id;
    }

    it('prints the size note under the heading', async () => {
      const cli = new GateCli({ sizeCap });
      const taskId = await oversizedTask(cli, { 'gate.json': GateFixture.validGateFile() });

      await cli.run('questions', taskId);

      expect(cli.output().split('\n')[1]).toContain(OVER);
    });

    it('includes the size note when gate.json is missing', async () => {
      const cli = new GateCli({ sizeCap });
      const taskId = await oversizedTask(cli, {});

      const error = await rejection(cli.run('questions', taskId));

      expect(error.message).toContain(OVER);
    });
  });

  it('shows the help with examples', async () => {
    const help = await new GateCli().help('questions');

    expect(help).toContain('Usage: fac questions');
    expect(help).toContain('Examples:');
  });
});

describe('formatGateQuestions', () => {
  it('names the files to read when there are no questions', () => {
    const gate: GateQuestions = { stage: 'design', summary: 'Review the layout.', questions: [] };

    const text = formatGateQuestions(gate, {
      taskId: 'T-001',
      taskDir: '.factory/tasks/T-001',
      boards: [],
      files: ['design.md'],
    });

    expect(text).toBe(
      [
        'T-001 waits at "design": Review the layout.',
        '',
        'No questions to answer. Read design.md in .factory/tasks/T-001/, then run fac approve T-001 or ' +
          'fac reply T-001 "<changes>".',
      ].join('\n')
    );
  });

  it('quotes a label with an apostrophe for the shell', () => {
    const gate = GateFixture.validGate();
    const [first] = gate.questions;
    if (first === undefined) {
      throw new Error('fixture has questions');
    }
    first.options[0] = { label: "Bob's store (Recommended)", description: 'A store.' };

    const text = formatGateQuestions(gate, { taskId: 'T-001', taskDir: '.factory/tasks/T-001', boards: [], files: [] });

    expect(text).toContain('--json \'{"answers":{"store":"Bob\'\\\'\'s store"}}\'');
  });
});

describe('fac answer', () => {
  const ANSWERS = JSON.stringify({ answers: { store: 'Redis' }, notes: 'Ship it soon.' });

  it('appends one stage-scoped reply and starts a driver', async () => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': GateFixture.validGateFile() });
    const before = cli.inboxLines(task.id);

    await cli.run('answer', task.id, '--json', ANSWERS);

    const { events } = cli.h.store.readInbox(task.id, before);

    expect(events).toEqual([
      {
        type: 'reply',
        stage: 'synthesize',
        text: anyString(),
        at: anyString(),
        source: 'cli',
        answers: [{ id: 'store', question: STORE_QUESTION, choices: ['Redis (Recommended)'] }],
      },
    ]);

    const [event] = events;
    const text = event?.type === 'reply' ? event.text : '';
    expect(text).toContain(`${STORE_QUESTION} -> Redis (Recommended)`);
    expect(text).toContain('Ship it soon.');
    expect(cli.h.starter.started).toContain(task.id);

    expect(cli.output()).toBe(
      `Answered ${task.id}; the stage revises once, then the task goes past the gate unless fac holds it.` +
        ' A driver started for it.'
    );
  });

  it('says the gate decides again when only notes are sent', async () => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': GateFixture.validGateFile() });

    await cli.run('answer', task.id, '--json', JSON.stringify({ answers: {}, notes: 'Ship it soon.' }));

    expect(cli.output()).toBe(
      `Sent notes to ${task.id}; the stage revises, and its gate decides again whether the task waits.` +
        ' A driver started for it.'
    );
  });

  it('records --source skill', async () => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': GateFixture.validGateFile() });
    const before = cli.inboxLines(task.id);

    await cli.run('answer', task.id, '--json', ANSWERS, '--source', 'skill');

    expect(cli.h.store.readInbox(task.id, before).events).toEqual([expect.objectContaining({ source: 'skill' })]);
  });

  it('rejects --source tui and writes nothing', async () => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': GateFixture.validGateFile() });
    const before = cli.inboxLines(task.id);

    const error = await rejection(cli.run('answer', task.id, '--json', ANSWERS, '--source', 'tui'));

    expect(error.message).toBe('--source must be cli or skill, not "tui".');
    expect(cli.inboxLines(task.id)).toBe(before);
  });

  it('reads the same JSON from --file', async () => {
    const viaJson = new GateCli();
    const viaFile = new GateCli();
    const jsonTask = await GateFixture.awaitingTask(viaJson.h, { 'gate.json': GateFixture.validGateFile() });
    const fileTask = await GateFixture.awaitingTask(viaFile.h, { 'gate.json': GateFixture.validGateFile() });
    const file = path.join(viaFile.h.repo.root, 'answers.json');
    fs.writeFileSync(file, ANSWERS);

    await viaJson.run('answer', jsonTask.id, '--json', ANSWERS);
    await viaFile.run('answer', fileTask.id, '--file', file);

    const replyText = (cli: GateCli, id: string) =>
      cli.h.store.readInbox(id, 0).events.map(event => 'text' in event && event.text);

    expect(replyText(viaFile, fileTask.id)).toEqual(replyText(viaJson, jsonTask.id));
  });

  it.each([
    ['an unknown id', ['--json', '{"answers":{"nope":"x"}}'], 'Unknown question id "nope"'],
    ['no answers and no notes', ['--json', '{"answers":{}}'], 'give at least one answer or a note'],
    ['an empty answer', ['--json', '{"answers":{"store":""}}'], 'an answer cannot be empty'],
    ['an empty answer list', ['--json', '{"answers":{"formats":[]}}'], 'an answer list cannot be empty'],
    ['invalid JSON', ['--json', '{'], 'invalid JSON'],
    ['a list for a pick-one question', ['--json', '{"answers":{"store":["Redis"]}}'], 'takes a single answer'],
    ['both flags', ['--json', ANSWERS, '--file', 'answers.json'], 'Use --json or --file, one at a time.'],
    ['neither flag', [], 'Give the answers with --json <answers> or --file <path>.'],
  ])('refuses %s and writes nothing', async (_name, flags, message) => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': GateFixture.validGateFile() });
    const before = cli.inboxLines(task.id);

    const error = await rejection(cli.run('answer', task.id, ...flags));

    expect(error.message).toContain(message);
    expect(cli.inboxLines(task.id)).toBe(before);
  });

  it('refuses a task that is not at a gate and writes nothing', async () => {
    const cli = new GateCli();
    const task = cli.h.newTask();

    const error = await rejection(cli.run('answer', task.id, '--json', ANSWERS));

    expect(error.message).toContain(`Cannot answer ${task.id}`);
    expect(cli.inboxLines(task.id)).toBe(0);
  });

  it('shows the help with examples', async () => {
    const help = await new GateCli().help('answer');

    expect(help).toContain('Usage: fac answer');
    expect(help).toContain('Examples:');
  });
});

describe('fac artifact', () => {
  const URL = 'https://claude.ai/artifact/x';

  function boardsGateFile(): string {
    return JSON.stringify({ ...GateFixture.validGate(), artifact: { boards: ['overview'] } });
  }

  async function outputOf(cli: GateCli, ...args: string[]): Promise<string> {
    cli.context.out.length = 0;
    await cli.run(...args);

    return cli.output();
  }

  it('records the link, marks the gate published and clears the notice', async () => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': boardsGateFile() });
    expect(await outputOf(cli, 'questions', task.id)).toContain(BOARDS_NOT_PUBLISHED);
    expect(await outputOf(cli, 'status', task.id)).toContain('canvas     -');

    const recorded = await outputOf(cli, 'artifact', task.id, '--url', URL);

    expect(recorded).toBe(`Recorded ${URL} for ${task.id}. Marked the boards of gate "synthesize" published.`);
    expect(JSON.parse(await outputOf(cli, 'questions', task.id, '--json'))).toHaveProperty('artifact.published', URL);
    expect(await outputOf(cli, 'questions', task.id)).not.toContain(BOARDS_NOT_PUBLISHED);
    expect(JSON.parse(await outputOf(cli, 'status', task.id, '--json'))).toHaveProperty('[0].artifactUrl', URL);
    expect(await outputOf(cli, 'status', task.id)).toContain(`canvas     ${URL}`);
  });

  it('puts the notice on the line after the heading', async () => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': boardsGateFile() });

    const lines = (await outputOf(cli, 'questions', task.id)).split('\n');

    expect(lines[1]).toBe(BOARDS_NOT_PUBLISHED);
  });

  it('prints a link to every board, then only the canvas once it is published', async () => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': JSON.stringify(GateFixture.boardsGate()) });
    const file = pathToFileURL(cli.h.repo.paths.taskDir(task.id)).href;

    const local = (await outputOf(cli, 'questions', task.id)).split('\n');
    await cli.run('artifact', task.id, '--url', URL);
    const published = (await outputOf(cli, 'questions', task.id)).split('\n');

    expect(local.slice(2, 6)).toEqual([
      `Board direction-dense: ${file}/design/direction-dense.dc.html`,
      `Board direction-airy: ${file}/design/direction-airy.dc.html`,
      `Board states: ${file}/design/states.dc.html`,
      '',
    ]);

    expect(published.slice(1, 3)).toEqual([`Design canvas: ${URL}`, '']);
  });

  it('leaves a gate without artifact alone', async () => {
    const cli = new GateCli();
    const task = await GateFixture.awaitingTask(cli.h, { 'gate.json': GateFixture.validGateFile() });

    const recorded = await outputOf(cli, 'artifact', task.id, '--url', URL);

    expect(recorded).toBe(`Recorded ${URL} for ${task.id}.`);
    expect(cli.h.store.readTaskFile(task.id, 'gate.json')).toBe(GateFixture.validGateFile());
    expect(JSON.parse(await outputOf(cli, 'status', task.id, '--json'))).toHaveProperty('[0].artifactUrl', URL);
  });

  it('refuses an unknown task', async () => {
    const cli = new GateCli();

    const error = await rejection(cli.run('artifact', 'T-999', '--url', 'https://x.dev'));

    expect(error.message).toBe('No task T-999');
  });

  it.each([
    ['a missing --url', [], 'Give the canvas URL with --url <url>.'],
    [
      'a non-https --url',
      ['--url', 'ftp://x'],
      '"ftp://x" is not an https:// URL, e.g. https://claude.ai/artifact/abc',
    ],
  ])('refuses %s with one line', async (_name, flags, message) => {
    const cli = new GateCli();
    const task = cli.h.newTask();

    const error = await rejection(cli.run('artifact', task.id, ...flags));

    expect(error.message).toBe(message);
  });

  it('shows the help with examples', async () => {
    const help = await new GateCli().help('artifact');

    expect(help).toContain('Usage: fac artifact');
    expect(help).toContain('Examples:');
    expect(help).toContain('fac artifact T-001 --url https://claude.ai/artifact/abc');
  });
});

describe('a gate with the questions of several personas', () => {
  it('shows every question and answers each by its id', async () => {
    const h = TastingWorkflow.harness({ taste: { gate: 'human' } });
    const context = new RecordingCliContext(h.app);
    const task = h.newTask();

    h.runner.enqueue(
      TastingWorkflow.cook(),
      ...TastingWorkflow.tasteRound({
        salt: { gate: TastingWorkflow.gateFile('salt', ['store', 'brand', 'amount']) },
        heat: { gate: TastingWorkflow.gateFile('heat', ['store', 'pan', 'oil']) },
      })
    );

    await h.drive(task.id);
    const ids = ['store', 'brand', 'amount', 'store-2', 'pan', 'oil'];

    await buildProgram(context).parseAsync(['questions', task.id], { from: 'user' });
    const text = context.out.join('\n');
    context.out.length = 0;
    await buildProgram(context).parseAsync(['questions', task.id, '--json'], { from: 'user' });
    const json = GateQuestionsSchema.parse(JSON.parse(context.out.join('\n')));

    expect([...text.matchAll(/\[([a-z0-9-]+), pick one\]/g)].map(match => match[1])).toEqual(ids);
    expect(text).toContain('Which store suits the salt?');
    expect(text).toContain('Which store suits the heat?');
    expect(json.questions.map(question => question.id)).toEqual(ids);

    const before = h.store.readInbox(task.id, 0).nextCursor;
    const answers = JSON.stringify({ answers: Object.fromEntries(ids.map(id => [id, 'More'])) });
    await buildProgram(context).parseAsync(['answer', task.id, '--json', answers], { from: 'user' });

    const [reply] = h.store.readInbox(task.id, before).events;

    expect(reply).toMatchObject({
      type: 'reply',
      stage: 'taste',
      answers: ids.map(id => ({ id, choices: ['More'] })),
    });
  });
});
