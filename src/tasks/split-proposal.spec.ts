import { describe, expect, it } from 'vitest';

import { parseJson } from '../config/parsing/zod-issues.js';
import {
  creationOrder,
  SPLIT_CONTRACT,
  SPLIT_EXAMPLE,
  type SplitEntry,
  SplitEntrySchema,
  SplitProposalSchema,
} from './split-proposal.js';

function entry(key: string, dependsOn: string[] = []): SplitEntry {
  return { key, title: `Add ${key}`, briefFile: `${key}.md`, dependsOn };
}

function reasonFor(...tasks: object[]): string | undefined {
  const parsed = parseJson(SplitProposalSchema, JSON.stringify({ tasks }));

  return parsed.ok ? undefined : parsed.reason;
}

describe('SplitProposalSchema', () => {
  it('accepts keys of other entries and task ids as dependencies', () => {
    expect(reasonFor(entry('store'), entry('page', ['store', 'T-001']))).toBeUndefined();
  });

  it('reads an entry without dependencies as one that waits for nothing', () => {
    const { dependsOn: _dependsOn, ...rest } = entry('store');

    expect(SplitEntrySchema.parse(rest).dependsOn).toEqual([]);
  });

  it.each<{ name: string; tasks: object[]; reason: string }>([
    {
      name: 'an unknown key',
      tasks: [entry('store'), entry('page', ['storage'])],
      reason: 'tasks.1.dependsOn.0: "storage" is neither the key of another entry nor a task id',
    },
    {
      name: 'a key used twice',
      tasks: [entry('store'), entry('store')],
      reason: 'tasks.1.key: keys must be unique; "store" appears twice',
    },
    {
      name: 'an entry that waits for itself',
      tasks: [entry('store'), entry('page', ['page'])],
      reason: 'tasks.1.dependsOn.0: "page" cannot depend on itself',
    },
    {
      name: 'a cycle of two',
      tasks: [entry('store', ['page']), entry('page', ['store'])],
      reason: 'tasks: the dependencies form a cycle: store -> page -> store',
    },
    {
      name: 'a cycle behind an entry outside it',
      tasks: [entry('docs', ['store']), entry('store', ['page']), entry('page', ['store'])],
      reason: 'tasks: the dependencies form a cycle: store -> page -> store',
    },
    {
      name: 'a key that is not kebab-case',
      tasks: [{ ...entry('store'), key: 'Store' }, entry('page')],
      reason: 'tasks.0.key: key must be kebab-case, e.g. "session-store"',
    },
    {
      name: 'a title of two lines',
      tasks: [{ ...entry('store'), title: 'Add\nstore' }, entry('page')],
      reason: 'tasks.0.title: title must be one line',
    },
    {
      name: 'a brief outside the task folder',
      tasks: [{ ...entry('store'), briefFile: '../store.md' }, entry('page')],
      reason: 'tasks.0.briefFile: briefFile must be a .md file name',
    },
  ])('rejects $name', ({ tasks, reason }) => {
    expect(reasonFor(...tasks)).toBe(reason);
  });

  it('rejects a split into one task and a file that is not JSON', () => {
    expect(reasonFor(entry('store'))).toMatch(/^tasks: /);

    expect(parseJson(SplitProposalSchema, '{')).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/^invalid JSON: /) as string,
    });
  });

  it('accepts the example of the prompt, whose contract names every field', () => {
    expect(SplitProposalSchema.parse(SPLIT_EXAMPLE)).toEqual(SPLIT_EXAMPLE);

    for (const field of Object.keys(SplitEntrySchema.shape)) {
      expect(SPLIT_CONTRACT).toMatch(new RegExp(`\\b${field}\\??:`));
    }
  });
});

describe('creationOrder', () => {
  function order(...tasks: SplitEntry[]): string[] {
    return creationOrder({ tasks }).map(({ key }) => key);
  }

  it('keeps the file order when every entry comes after what it waits for', () => {
    expect(order(entry('a'), entry('b', ['a']), entry('c', ['T-001']))).toEqual(['a', 'b', 'c']);
  });

  it('puts an entry after its dependencies, direct or not', () => {
    expect(order(entry('a', ['b']), entry('b', ['c']), entry('c'), entry('d'))).toEqual(['c', 'b', 'a', 'd']);
  });
});
