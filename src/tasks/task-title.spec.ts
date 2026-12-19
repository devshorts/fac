import { describe, expect, it } from 'vitest';

import type { InboxEvent } from './task-state.js';

import { FactoryError } from '../engine/errors.js';
import {
  deriveTaskTitle,
  latestTitle,
  NEW_TASK_EXAMPLE,
  requestedTitle,
  requireTaskTitle,
  TASK_TITLE_MAX,
} from './task-title.js';

const AT = '2026-01-01T12:00:00.000Z';

describe('requireTaskTitle', () => {
  it('trims the title', () => {
    expect(requireTaskTitle('  Add login \n', 'fac new "Add dark mode"')).toBe('Add login');
  });

  it.each(['', ' \t\n'])('rejects the blank title %j and shows the example', raw => {
    const requiring = () => requireTaskTitle(raw, 'fac new "Add dark mode"');

    expect(requiring).toThrow(FactoryError);
    expect(requiring).toThrow(/^A task needs a title, e\.g\. fac new "Add dark mode"$/);
  });
});

describe('deriveTaskTitle', () => {
  it.each([
    ['Fix login timeout', 'Fix login timeout'],
    ['\n\n  Fix it\nmore', 'Fix it'],
    ['## Add   CSV\texport', 'Add CSV export'],
    ['#\n# Real', 'Real'],
  ])('derives the title of %j', (brief, title) => {
    expect(deriveTaskTitle(brief, NEW_TASK_EXAMPLE)).toBe(title);
  });

  it('cuts a long first line at a word boundary', () => {
    const brief = 'word '.repeat(20).trim();

    const title = deriveTaskTitle(brief, NEW_TASK_EXAMPLE);

    expect(title.length).toBeLessThanOrEqual(TASK_TITLE_MAX);
    expect(title.length).toBeGreaterThan(TASK_TITLE_MAX / 2);
    expect(title).toMatch(/^(word )*word$/);
  });

  it('hard-cuts a long word', () => {
    expect(deriveTaskTitle('x'.repeat(100), NEW_TASK_EXAMPLE)).toBe('x'.repeat(TASK_TITLE_MAX));
  });

  it('rejects a brief with no text and shows the example', () => {
    const deriving = () => deriveTaskTitle('  \n\t', NEW_TASK_EXAMPLE);

    expect(deriving).toThrow(FactoryError);
    expect(deriving).toThrow(/needs a brief, e\.g\. fac new Fix login timeout$/);
  });
});

describe('latestTitle', () => {
  it('reads the last rename', () => {
    const title = latestTitle('Old', [
      { type: 'rename', title: 'One', at: AT },
      { type: 'rename', title: 'Two', at: AT },
      { type: 'stop', at: AT },
    ]);

    expect(title).toBe('Two');
  });

  it('falls back to the current title without a rename', () => {
    expect(latestTitle('Old', [{ type: 'stop', at: AT }])).toBe('Old');
  });
});

describe('requestedTitle', () => {
  it('reads renames that the task has already applied', () => {
    const events: InboxEvent[] = [
      { type: 'stop', at: AT },
      { type: 'rename', title: 'New', at: AT },
      { type: 'stop', at: AT },
    ];

    const store = {
      readInbox: (_taskId: string, cursor: number) => ({ events: events.slice(cursor), nextCursor: events.length }),
    };

    expect(requestedTitle(store, { id: 'T-001', title: 'Old' })).toBe('New');
  });
});
