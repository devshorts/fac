import { describe, expect, it } from 'vitest';

import type { SplitEntry } from '../../../tasks/split-proposal.js';
import type { TaskState } from '../../../tasks/task-state.js';

import { EngineFixtures } from '../../../testing/engine-fixtures.js';
import { readSplitProposal, type SplitProposalRead } from './split-proposal-reader.js';

const PARENT = 'T-001';

const TASKS: TaskState[] = [
  EngineFixtures.task({ id: PARENT, status: 'awaiting_gate' }),
  EngineFixtures.task({ id: 'T-002', status: 'running' }),
  EngineFixtures.task({ id: 'T-003', status: 'cancelled' }),
  EngineFixtures.task({ id: 'T-004', status: 'ready', dependsOn: [PARENT] }),
  EngineFixtures.task({ id: 'T-005', status: 'split' }),
];

function entries(dependsOn: string[]): SplitEntry[] {
  return [
    { key: 'store', title: 'Add the store', briefFile: 'store.md', dependsOn },
    { key: 'page', title: 'Add the page', briefFile: 'page.md', dependsOn: ['store'] },
  ];
}

function read(files: Record<string, string>): SplitProposalRead {
  return readSplitProposal({ list: () => TASKS, readTaskFile: (_taskId, name) => files[name] }, PARENT);
}

function readWith(dependsOn: string[], briefs: Record<string, string> = {}): SplitProposalRead {
  return read({
    'split.json': JSON.stringify({ tasks: entries(dependsOn) }),
    'store.md': 'Store sessions.',
    'page.md': 'Show sessions.',
    ...briefs,
  });
}

describe('readSplitProposal', () => {
  it('finds no split without a file or in a blank one', () => {
    expect(read({})).toEqual({ kind: 'none' });
    expect(read({ 'split.json': ' \n' })).toEqual({ kind: 'none' });
  });

  it('reads a split that waits for an existing task', () => {
    expect(readWith(['T-002'])).toEqual({ kind: 'ok', split: { tasks: entries(['T-002']) } });
  });

  it.each([
    { name: 'an unknown task', id: 'T-404', reason: 'T-404 does not exist.' },
    { name: 'a cancelled task', id: 'T-003', reason: 'T-003 is cancelled; nothing can wait for it.' },
    { name: 'the task itself', id: PARENT, reason: 'T-001 cannot wait for itself.' },
    { name: 'a task that waits for it', id: 'T-004', reason: 'T-001 -> T-004 -> T-001 would form a cycle.' },
    { name: 'a split task', id: 'T-005', reason: 'T-005 was split; wait for its parts instead.' },
  ])('rejects a dependency on $name', ({ id, reason }) => {
    expect(readWith([id])).toEqual({
      kind: 'invalid',
      reason: `split.json is invalid: tasks.0.dependsOn.0: ${reason}`,
    });
  });

  it('rejects a brief file that is missing or blank', () => {
    const reason = 'split.json is invalid: tasks.1.briefFile: page.md is missing or empty';

    expect(readWith([], { 'page.md': ' \n' })).toEqual({ kind: 'invalid', reason });

    expect(read({ 'split.json': JSON.stringify({ tasks: entries([]) }), 'store.md': 'Store.' })).toEqual({
      kind: 'invalid',
      reason,
    });
  });

  it('names the problem of a file that does not fit the schema', () => {
    expect(readWith(['storage'])).toEqual({
      kind: 'invalid',
      reason: 'split.json is invalid: tasks.0.dependsOn.0: "storage" is neither the key of another entry nor a task id',
    });
  });
});
