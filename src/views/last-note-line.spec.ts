import { describe, expect, it } from 'vitest';

import { lastNoteLine } from './last-note-line.js';

describe('lastNoteLine', () => {
  it.each([
    { note: 'first\n  last  \n\n', line: 'last' },
    { note: ' \n', line: undefined },
    { note: undefined, line: undefined },
  ])('reads $line from $note', ({ note, line }) => {
    expect(lastNoteLine(note)).toBe(line);
  });
});
