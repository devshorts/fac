import fs from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import type { InboxEvent } from '../tasks/task-state.js';
import { CapturingCliContext } from '../testing/capturing-cli-context.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import type { DecisionEntry } from '../views/decision-log.js';
import { buildProgram } from './program.js';

const HEADERS = ['WHEN (UTC)', 'TASK', 'STAGE', 'ACTION', 'BY', 'DETAIL'];
const STORE_ANSWER: InboxEvent = {
  type: 'reply',
  stage: 'plan',
  text: 'Answers to the gate questions:\n- Which store? -> Redis',
  at: '2026-12-14T10:00:00.000Z',
  source: 'tui',
  answers: [{ id: 'store', question: 'Which store?', choices: ['Redis'] }],
};
const STOP: InboxEvent = { type: 'stop', at: '2026-12-14T11:00:00.000Z' };
const APPROVE: InboxEvent = { type: 'approve', stage: 'plan', at: '2026-12-14T12:00:00.000Z', source: 'skill' };

const harnesses: DriverHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach((created) => created.dispose());
});

/** A repo with tasks whose inbox lines are seeded, and `fac` over it. */
class DecisionsCli {
  readonly h = DriverHarness.create({
    workflow: { stages: [{ name: 'plan', description: 'Plan', persona: 'planner' }] },
    personas: [{ name: 'planner', description: 'Plans', prompt: 'You plan.' }],
  });

  constructor() {
    harnesses.push(this.h);
  }

  seedTask(...events: InboxEvent[]): string {
    const id = this.h.store.allocateId();
    this.h.store.init(EngineFixtures.task({ id }));
    fs.writeFileSync(this.h.repo.paths.inboxFile(id), events.map((event) => `${JSON.stringify(event)}\n`).join(''));
    return id;
  }

  async run(...args: string[]): Promise<string> {
    const context = new CapturingCliContext(this.h.app);
    await buildProgram(context).parseAsync(['decisions', ...args], { from: 'user' });
    return context.output;
  }
}

function tableRows(output: string): string[][] {
  return output.split('\n').map((line) => line.split(/\s{2,}/));
}

describe('fac decisions', () => {
  it('prints one task oldest first', async () => {
    const cli = new DecisionsCli();
    const task = cli.seedTask(STORE_ANSWER, APPROVE);
    cli.seedTask(STOP);

    const output = await cli.run(task);

    expect(tableRows(output)).toEqual([
      HEADERS,
      ['2026-12-14 10:00', task, 'plan', 'answer', 'TUI', 'Which store? -> Redis'],
      ['2026-12-14 12:00', task, 'plan', 'approve', 'Claude session', '-'],
    ]);
  });

  it('prints all tasks newest first', async () => {
    const cli = new DecisionsCli();
    const first = cli.seedTask(STORE_ANSWER, APPROVE);
    const second = cli.seedTask(STOP);

    const output = await cli.run();

    expect(tableRows(output)).toEqual([
      HEADERS,
      ['2026-12-14 12:00', first, 'plan', 'approve', 'Claude session', '-'],
      ['2026-12-14 11:00', second, '-', 'stop', '-', '-'],
      ['2026-12-14 10:00', first, 'plan', 'answer', 'TUI', 'Which store? -> Redis'],
    ]);
  });

  it('--json prints the entries in the order of the text', async () => {
    const cli = new DecisionsCli();
    const first = cli.seedTask(STORE_ANSWER);
    const second = cli.seedTask(STOP);

    const all = JSON.parse(await cli.run('--json')) as DecisionEntry[];
    const one = JSON.parse(await cli.run(first, '--json')) as DecisionEntry[];

    expect(all).toEqual([
      { taskId: second, at: '2026-12-14T11:00:00.000Z', kind: 'stop' },
      {
        taskId: first,
        at: '2026-12-14T10:00:00.000Z',
        kind: 'answer',
        stage: 'plan',
        source: 'tui',
        answers: [{ id: 'store', question: 'Which store?', choices: ['Redis'] }],
        text: 'Answers to the gate questions:\n- Which store? -> Redis',
      },
    ]);
    expect(one).toEqual(all.slice(1));
  });

  it('prints No decisions yet. or an empty list', async () => {
    const cli = new DecisionsCli();
    const task = cli.seedTask();

    expect(await cli.run(task)).toBe('No decisions yet.');
    expect(await cli.run()).toBe('No decisions yet.');
    expect(JSON.parse(await cli.run(task, '--json'))).toEqual([]);
  });

  it('rejects an unknown task', async () => {
    const cli = new DecisionsCli();

    await expect(cli.run('T-999')).rejects.toThrow(new FactoryError('No task T-999'));
  });
});
