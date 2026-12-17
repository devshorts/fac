import { describe, expect, it } from 'vitest';

import { assertDistinctActions, pressedKey, requireSelected } from './key-feature.js';

describe('assertDistinctActions', () => {
  it('refuses an action two features declare', () => {
    expect(() => {
      assertDistinctActions([{ open: true }, { pick: false }, { open: false }]);
    }).toThrow('Two key features declare the action open');
  });

  it('accepts features with different actions', () => {
    expect(() => {
      assertDistinctActions([{ open: true, close: false }, { pick: false }]);
    }).not.toThrow();
  });
});

describe('what a handler needs', () => {
  it('throws when no task is selected', () => {
    expect(() => requireSelected({ selected: undefined })).toThrow('No task selected.');
  });

  it('gives the key that ran the action, and throws when there is none', () => {
    expect(pressedKey({ firstKey: () => 'z' }, 'open')).toBe('z');
    expect(() => pressedKey({ firstKey: () => undefined }, 'open')).toThrow('No key is bound to open');
  });
});
