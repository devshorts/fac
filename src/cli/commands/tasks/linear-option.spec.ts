import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskState } from '../../../tasks/task-state.js';
import type { Ticket, TicketSource } from '../../../tickets/ticket-source.js';

import { FactoryError } from '../../../engine/errors.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { RecordingCliContext } from '../../../testing/recording-cli-context.js';
import { buildProgram } from '../../program.js';

const TICKET: Ticket = {
  ref: { source: 'Linear', id: 'ENG-123', url: 'https://linear.app/acme/issue/ENG-123/fix-login' },
  title: 'Fix login timeout',
  description: 'Sessions expire after 5 min.\n\nThey should last 30.',
};

/** Gives `ticket` for its own id and rejects every other one. */
function sourceOf(ticket: Ticket): TicketSource {
  return {
    read: ticketId =>
      ticketId === ticket.ref.id
        ? Promise.resolve(ticket)
        : Promise.reject(new FactoryError(`No ticket ${ticketId}. Check the id.`)),
  };
}

/** A one-stage repo plus a CLI over its app that reads tickets from a fake source. */
class TicketCli {
  readonly h = DriverHarness.create({
    workflow: { stages: [{ name: 'intake', description: 'Intake', persona: 'intake' }] },
    personas: [{ name: 'intake', description: 'Intake', prompt: 'You take in.' }],
  });

  private readonly context: RecordingCliContext;

  constructor(ticket: Ticket = TICKET) {
    this.context = new RecordingCliContext(this.h.app, { linearTickets: sourceOf(ticket) });
    onTestFinished(() => this.h.dispose());
  }

  brief(taskId: string): string {
    return fs.readFileSync(path.join(this.h.repo.paths.taskDir(taskId), 'brief.md'), 'utf8');
  }

  async run(...args: string[]): Promise<string> {
    const start = this.context.out.length;
    await buildProgram(this.context).parseAsync(args, { from: 'user' });

    return this.context.out.slice(start).join('\n');
  }

  /** The fields that the scheduling options set. */
  scheduling(taskId: string): Pick<TaskState, 'brainstorm' | 'dependsOn' | 'hold' | 'parent' | 'size'> {
    const { brainstorm, hold, dependsOn, parent, size } = this.h.task(taskId);

    return { brainstorm, hold, dependsOn, parent, size };
  }
}

describe('fac --linear', () => {
  it('creates a task from the ticket', async () => {
    const cli = new TicketCli();
    const plain = new TicketCli();

    const output = await cli.run('--linear', 'ENG-123');

    expect(output).toBe(await plain.run('new', TICKET.title));
    expect(cli.h.store.list()).toHaveLength(1);
    expect(cli.h.task('T-001')).toMatchObject({ title: TICKET.title, ticket: TICKET.ref });
    expect(cli.brief('T-001')).toContain(TICKET.description);
  });

  it('leaves the brief empty for a ticket without a description', async () => {
    const cli = new TicketCli({ ...TICKET, description: '' });

    await cli.run('--linear', 'ENG-123', '--hold');

    expect(cli.brief('T-001').trim()).toBe(`# ${TICKET.title}`);
  });

  it('shows the ticket in fac status, and - for a task without one', async () => {
    const cli = new TicketCli();
    await cli.run('--linear', 'ENG-123', '--hold');
    await cli.run('new', 'Other', '--hold');

    expect(await cli.run('status', 'T-001')).toContain(`\nticket     Linear ENG-123 ${TICKET.ref.url}`);
    expect(await cli.run('status', 'T-002')).toMatch(/^ticket {5}-$/m);
  });

  it.each([
    { options: ['--hold'], expected: { hold: { source: 'cli' } } },
    { options: ['--no-start'], expected: { hold: { source: 'cli' } } },
    { options: ['--after', 'T-001', '--after', 'T-002'], expected: { dependsOn: ['T-001', 'T-002'] } },
    { options: ['--parent', 'T-001'], expected: { parent: 'T-001' } },
    { options: ['--size', 'small'], expected: { size: { value: 'small', source: 'given' } } },
    { options: ['--brainstorm'], expected: { brainstorm: { untilStop: true } } },
  ])('takes $options as fac new does', async ({ options, expected }) => {
    const cli = new TicketCli();
    await cli.run('new', 'First', '--hold');
    await cli.run('new', 'Second', '--hold');

    await cli.run('new', TICKET.title, ...options);
    await cli.run('--linear', 'ENG-123', ...options);

    expect(cli.scheduling('T-004')).toMatchObject(expected);
    expect(cli.scheduling('T-004')).toEqual(cli.scheduling('T-003'));
  });

  it('creates no task, branch or worktree when the ticket cannot be read', async () => {
    const cli = new TicketCli();
    const { paths } = cli.h.repo;
    const branches = cli.h.repo.git('branch');

    await expect(cli.run('--linear', 'ENG-999')).rejects.toThrow(/^No ticket ENG-999\. Check the id\.$/);

    expect(cli.h.store.list()).toEqual([]);
    expect(fs.existsSync(paths.taskDir('T-001'))).toBe(false);
    expect(fs.existsSync(paths.absolute(paths.relativeWorktree('T-001')))).toBe(false);
    expect(cli.h.repo.git('branch')).toBe(branches);
  });

  it.each([
    {
      args: ['--linear', 'ENG-123', '--brief', 'y'],
      message: '--linear takes the brief from the ticket; leave out --brief and --brief-file.',
    },
    {
      args: ['--linear', 'ENG-123', '--brief-file', 'y.md'],
      message: '--linear takes the brief from the ticket; leave out --brief and --brief-file.',
    },
    { args: ['--hold'], message: '--hold needs --linear <ticket>.' },
    { args: ['--no-start'], message: '--no-start needs --linear <ticket>.' },
    { args: ['--after', 'T-001'], message: '--after needs --linear <ticket>.' },
    { args: ['--brief', 'y'], message: '--brief needs --linear <ticket>.' },
    { args: ['--hold', 'new', 'X'], message: '--hold does not go with the command new.' },
    { args: ['--no-start', 'new', 'X'], message: '--no-start does not go with the command new.' },
    { args: ['--linear', 'ENG-123', 'new', 'X'], message: '--linear does not go with the command new.' },
  ])('refuses $args before creating anything', async ({ args, message }) => {
    const cli = new TicketCli();

    await expect(cli.run(...args)).rejects.toThrow(new FactoryError(message));

    expect(cli.h.store.list()).toEqual([]);
  });
});
