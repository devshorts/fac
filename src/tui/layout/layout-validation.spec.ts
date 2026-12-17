import { describe, expect, it } from 'vitest';

import { column, pane, row, TWO_VIEW_LOG_CATALOG } from '../../testing/layout-trees.js';
import { DEFAULT_LAYOUT } from './default-layout.js';
import { type LayoutIssue, validateLayout } from './layout-validation.js';

const { dashboard } = DEFAULT_LAYOUT;

function issuesOf(raw: unknown): readonly LayoutIssue[] {
  const result = validateLayout(raw);

  return result.ok ? [] : result.issues;
}

function pathsOf(raw: unknown): string[] {
  return issuesOf(raw).map(issue => issue.path);
}

/** The default layout with `node` as its dashboard. */
function withDashboard(node: unknown): unknown {
  return { ...DEFAULT_LAYOUT, dashboard: node };
}

/** The default layout with `node` as its whole task view. */
function withTaskView(node: unknown): unknown {
  return { ...DEFAULT_LAYOUT, taskView: node };
}

/** The default layout with a task view of two tabs: Chat, then `node`. */
function withSecondTab(node: unknown): unknown {
  const children = [
    { label: 'Chat', node: pane('chat') },
    { label: 'More', node },
  ];

  return { ...DEFAULT_LAYOUT, taskView: { type: 'tabs', children } };
}

describe('validateLayout', () => {
  it.each([
    { layout: 'a pane that names its view', raw: withDashboard(row(pane('task-list', 'list'), pane('task-detail'))) },
    {
      layout: 'the dashboard with its panes swapped',
      raw: withDashboard(column(pane('task-detail'), pane('task-list'))),
    },
    {
      layout: 'cards that share a tab',
      raw: withSecondTab(column(row(pane('now'), pane('links')), pane('brief-card'))),
    },
    { layout: 'a pane as the task view', raw: withTaskView(pane('chat')) },
  ])('accepts $layout', ({ raw }) => {
    expect(validateLayout(raw)).toEqual({ ok: true, layout: raw });
  });

  it('checks a view against the given catalog', () => {
    const raw = withSecondTab(pane('log', 'wide'));

    expect(validateLayout(raw, TWO_VIEW_LOG_CATALOG)).toEqual({ ok: true, layout: raw });
    expect(pathsOf(raw)).toEqual(['taskView.children.1.node.view']);
  });

  it.each([
    {
      problem: 'an unknown widget',
      raw: withSecondTab({ type: 'pane', widget: 'clock' }),
      path: 'taskView.children.1.node.widget',
    },
    {
      problem: 'a widget from the other screen',
      raw: withDashboard(row(dashboard, pane('log'))),
      path: 'dashboard.children.1.widget',
    },
    {
      problem: 'a widget used twice on one screen',
      raw: withDashboard(row(dashboard, pane('task-list'))),
      path: 'dashboard.children.1.widget',
    },
    { problem: 'a missing required widget', raw: withDashboard(pane('task-list')), path: 'dashboard' },
    {
      problem: 'a view the widget does not have',
      raw: withDashboard(row(pane('task-list', 'board'), pane('task-detail'))),
      path: 'dashboard.children.0.view',
    },
    { problem: 'a ratio of 0', raw: withDashboard({ ...dashboard, ratio: 0 }), path: 'dashboard.ratio' },
    { problem: 'a ratio of 1', raw: withDashboard({ ...dashboard, ratio: 1 }), path: 'dashboard.ratio' },
    {
      problem: 'a split with one child',
      raw: withSecondTab({ type: 'split', direction: 'column', children: [pane('decisions')] }),
      path: 'taskView.children.1.node.children',
    },
    {
      problem: 'a split with three children',
      raw: withSecondTab({
        type: 'split',
        direction: 'column',
        children: [pane('decisions'), pane('links'), pane('brief-card')],
      }),
      path: 'taskView.children.1.node.children',
    },
    { problem: 'an unknown key on a split', raw: withDashboard({ ...dashboard, color: 'red' }), path: 'dashboard' },
    { problem: 'an unknown key on the layout', raw: { ...DEFAULT_LAYOUT, color: 'red' }, path: '' },
    {
      problem: 'tabs below the root',
      raw: withSecondTab({ type: 'tabs', children: [{ label: 'Log', node: pane('log') }] }),
      path: 'taskView.children.1.node.type',
    },
    {
      problem: 'a fractional stackBelow',
      raw: withDashboard({ ...dashboard, stackBelow: 80.5 }),
      path: 'dashboard.stackBelow',
    },
  ])('rejects $problem', ({ raw, path }) => {
    expect(pathsOf(raw)).toEqual([path]);
  });

  it('rejects a task view without chat', () => {
    expect(issuesOf(withTaskView(pane('log')))).toEqual([
      { path: 'taskView', message: 'taskView needs the widget "chat"' },
    ]);
  });

  it.each([
    { tree: 'two views without tabs', raw: withTaskView(row(pane('chat'), pane('log'))), path: 'taskView', id: 'chat' },
    {
      tree: 'a card and two views in a tab',
      raw: withSecondTab(column(pane('now'), row(pane('log'), pane('files')))),
      path: 'taskView.children.1.node',
      id: 'log',
    },
  ])('rejects a view that shares a tab: $tree', ({ raw, path, id }) => {
    expect(issuesOf(raw)).toEqual([
      { path, message: `"${id}" needs a tab of its own; only Overview cards share a tab` },
    ]);
  });

  it('reports unrelated problems together', () => {
    const noChat = { type: 'tabs', children: [{ label: 'Log', node: pane('log') }] };

    expect(pathsOf({ dashboard: { ...dashboard, ratio: 2 }, taskView: noChat })).toEqual([
      'dashboard.ratio',
      'taskView',
    ]);
  });

  it('reports the problems inside a split that has too few children', () => {
    const split = { type: 'split', direction: 'column', children: [{ type: 'pane', widget: 'clock' }] };

    expect(pathsOf(withSecondTab(split)).sort()).toEqual([
      'taskView.children.1.node.children',
      'taskView.children.1.node.children.0.widget',
    ]);
  });

  it('checks the widgets below a node of an unknown type', () => {
    expect(pathsOf(withDashboard({ ...row(dashboard, pane('log')), type: 'grid' }))).toEqual([
      'dashboard.type',
      'dashboard.children.1.widget',
    ]);
  });

  it.each([
    { name: 'null', raw: null, paths: [''] },
    { name: 'a string', raw: 'x', paths: [''] },
    { name: 'an empty object', raw: {}, paths: ['dashboard', 'taskView'] },
    { name: 'null screens', raw: { dashboard: null, taskView: null }, paths: ['dashboard', 'taskView'] },
  ])('never throws on $name', ({ raw, paths }) => {
    expect(pathsOf(raw)).toEqual(paths);
  });

  it('never throws on a layout that contains itself', () => {
    const children: unknown[] = [pane('task-list')];
    const cyclic = { type: 'split', direction: 'row', children };
    children.push(cyclic);

    expect(pathsOf(withDashboard(cyclic))).toEqual(['']);
  });

  it.each([
    { key: 'scroll', value: 3 },
    { key: 'focus', value: true },
    { key: 'draft', value: 'x' },
  ])('rejects runtime state on a pane: $key', ({ key, value }) => {
    const [issue, ...others] = issuesOf(withSecondTab({ ...pane('log'), [key]: value }));

    expect(others).toEqual([]);
    expect(issue?.path).toBe('taskView.children.1.node');
    expect(issue?.message).toContain(`"${key}"`);
  });
});
