import { describe, expect, it } from 'vitest';

import type { InboxEvent } from './task-state.js';

import { FactoryError } from '../engine/errors.js';
import { latestTitle, requestedTitle, requireTaskTitle } from './task-title.js';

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
