import { describe, expect, it } from 'vitest';

import { issuePath } from '../../config/parsing/zod-issues.js';
import { pane, row } from '../../testing/layout-trees.js';
import { DEFAULT_LAYOUT } from './default-layout.js';
import { UiLayoutSchema } from './layout-schema.js';
import { childPath, nodeFieldPath, tabNodePath } from './node-path.js';

/** The paths of the problems zod finds in `raw`. */
function zodPaths(raw: unknown): string[] {
  const issues = UiLayoutSchema.safeParse(raw).error?.issues ?? [];

  return issues.map(issue => issuePath(issue.path));
}

describe('childPath', () => {
  it('adds the index of the child', () => {
    expect(childPath('dashboard', 1)).toBe('dashboard.children.1');
  });

  it('matches the path of a zod issue at the same node', () => {
    const unknownKey = { ...pane('task-detail'), color: 'red' };
    const dashboard = row(pane('task-list'), unknownKey);

    expect(zodPaths({ ...DEFAULT_LAYOUT, dashboard })).toEqual([childPath('dashboard', 1)]);
  });
});

describe('nodeFieldPath', () => {
  it('adds the node field', () => {
    expect(nodeFieldPath('dashboard')).toBe('dashboard.node');
  });
});

describe('tabNodePath', () => {
  it('adds the index of the tab and its node field', () => {
    expect(tabNodePath('taskView', 2)).toBe('taskView.children.2.node');
  });

  it('matches the path of a zod issue at the same node', () => {
    const children = [
      { label: 'Chat', node: pane('chat') },
      { label: 'Log', node: { ...pane('log'), color: 'red' } },
    ];

    expect(zodPaths({ ...DEFAULT_LAYOUT, taskView: { type: 'tabs', children } })).toEqual([tabNodePath('taskView', 1)]);
  });
});
