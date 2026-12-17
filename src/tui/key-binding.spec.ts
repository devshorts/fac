import { describe, expect, it } from 'vitest';

import { type KeyBinding, sectionRows } from './key-binding.js';

describe('sectionRows', () => {
  it('keeps the rows of one help section in their order', () => {
    const row = (action: string, helpSection: 'graph' | 'list'): KeyBinding<string> => ({
      action,
      scopes: ['dashboard'],
      keys: [],
      description: action,
      helpSection,
    });

    const rows = [row('second', 'graph'), row('other', 'list'), row('first', 'graph')];

    expect(sectionRows(rows, 'graph').map(({ action }) => action)).toEqual(['second', 'first']);
  });
});
