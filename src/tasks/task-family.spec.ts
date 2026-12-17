import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { childIdLookup, siblingBelow, taskFamily } from './task-family.js';

const { task } = EngineFixtures;

describe('taskFamily', () => {
  const parent = task({ id: 'T-001', title: 'Add billing' });

  it('is undefined for a task without a parent', () => {
    expect(taskFamily(parent, [parent, task({ id: 'T-002', parent: 'T-001' })])).toBeUndefined();
  });

  it('names the parent and lists the other tasks with the same parent', () => {
    const self = task({ id: 'T-002', parent: 'T-001' });

    const sibling = task({
      id: 'T-003',
      title: 'Add export',
      branch: 'factory/T-003-add-export',
      status: 'done',
      parent: 'T-001',
    });

    const others = [task({ id: 'T-004' }), task({ id: 'T-005', parent: 'T-004' })];

    const family = taskFamily(self, [parent, self, sibling, ...others]);

    expect(family).toEqual({
      parent: { id: 'T-001', title: 'Add billing' },
      siblings: [{ id: 'T-003', title: 'Add export', branch: 'factory/T-003-add-export', status: 'done' }],
      before: [],
      after: [],
    });
  });

  it('finds every sibling directly before and after the task', () => {
    const self = task({ id: 'T-004', parent: 'T-001', dependsOn: ['T-002', 'T-003'] });

    const siblings = [
      task({ id: 'T-002', parent: 'T-001' }),
      task({ id: 'T-003', parent: 'T-001', dependsOn: ['T-002'] }),
      task({ id: 'T-005', parent: 'T-001', dependsOn: ['T-004'] }),
      task({ id: 'T-006', parent: 'T-001', dependsOn: ['T-004'] }),
      task({ id: 'T-007', parent: 'T-001', dependsOn: ['T-006'] }),
    ];

    expect(taskFamily(self, [parent, self, ...siblings])).toMatchObject({
      before: ['T-002', 'T-003'],
      after: ['T-005', 'T-006'],
    });
  });

  it('leaves out dependencies between the task and tasks that are not siblings', () => {
    const self = task({ id: 'T-002', parent: 'T-001', dependsOn: ['T-001', 'T-003'] });
    const strangers = [task({ id: 'T-003' }), task({ id: 'T-004', dependsOn: ['T-002'] })];

    expect(taskFamily(self, [parent, self, ...strangers])).toMatchObject({ siblings: [], before: [], after: [] });
  });

  it('has no title for a parent that is not among the tasks', () => {
    const self = task({ id: 'T-002', parent: 'T-001' });
    const sibling = task({ id: 'T-003', parent: 'T-001' });

    const family = taskFamily(self, [self, sibling]);

    expect(family?.parent.id).toBe('T-001');
    expect(family?.parent.title).toBeUndefined();
    expect(family?.siblings.map(({ id }) => id)).toEqual(['T-003']);
  });
});

describe('siblingBelow', () => {
  const self = task({ id: 'T-004', parent: 'T-001', dependsOn: ['T-002', 'T-003', 'T-009'] });
  const first = task({ id: 'T-002', parent: 'T-001' });
  const second = task({ id: 'T-003', parent: 'T-001' });
  const stranger = task({ id: 'T-009' });

  it('is the one sibling that is not done', () => {
    expect(siblingBelow(self, [{ ...first, status: 'done' }, second, stranger, self])?.id).toBe('T-003');
  });

  it('is undefined while two siblings are not done, and once all are', () => {
    expect(siblingBelow(self, [first, second, stranger, self])).toBeUndefined();

    const done = [first, second].map(sibling => ({ ...sibling, status: 'done' as const }));
    expect(siblingBelow(self, [...done, stranger, self])).toBeUndefined();
  });

  it('is undefined for a dependency outside the family', () => {
    const { parent: _parent, ...orphan } = self;

    expect(siblingBelow({ ...self, dependsOn: ['T-009'] }, [stranger, self])).toBeUndefined();
    expect(siblingBelow({ ...orphan, dependsOn: ['T-009'] }, [stranger, orphan])).toBeUndefined();
  });
});

describe('childIdLookup', () => {
  const childIdsOf = childIdLookup([
    task({ id: 'T-001' }),
    task({ id: 'T-002', parent: 'T-001' }),
    task({ id: 'T-003', parent: 'T-002' }),
    task({ id: 'T-004', parent: 'T-001' }),
  ]);

  it('lists child ids in the order of the tasks', () => {
    expect(childIdsOf('T-001')).toEqual(['T-002', 'T-004']);
    expect(childIdsOf('T-002')).toEqual(['T-003']);
  });

  it('is [] for an id with no children', () => {
    expect(childIdsOf('T-004')).toEqual([]);
    expect(childIdsOf('T-009')).toEqual([]);
  });
});
