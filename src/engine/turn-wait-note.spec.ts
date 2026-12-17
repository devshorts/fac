import { describe, expect, it } from 'vitest';

import { turnWaitNote, withoutTurnWait } from './turn-wait-note.js';

describe('turnWaitNote', () => {
  it('names the task that has the turn', () => {
    expect(turnWaitNote({ holder: 'T-012' })).toBe('waits for its turn; T-012 runs this stage');
  });

  it('leaves the holder out when it is unknown', () => {
    expect(turnWaitNote({ holder: undefined })).toBe('waits for its turn');
  });
});

describe('withoutTurnWait', () => {
  it.each([
    { name: 'no note', note: undefined, expected: undefined },
    { name: 'another note', note: 'chat failed: x', expected: 'chat failed: x' },
    { name: 'only a wait line', note: turnWaitNote({ holder: 'T-012' }), expected: undefined },
    {
      name: 'a wait line between other lines',
      note: `first\n${turnWaitNote({ holder: undefined })}\nlast`,
      expected: 'first\nlast',
    },
  ])('drops the wait lines: $name', ({ note, expected }) => {
    expect(withoutTurnWait(note)).toBe(expected);
  });
});
