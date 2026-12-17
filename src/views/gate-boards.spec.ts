import { describe, expect, it } from 'vitest';

import { GateFixture } from '../testing/gate-fixture.js';
import { boardPath, gateBoardLinks } from './gate-boards.js';

const CANVAS = 'https://claude.ai/artifact/x';

describe('gateBoardLinks', () => {
  it('links every board in file order before the canvas is published', () => {
    expect(gateBoardLinks(GateFixture.boardsGate(), name => boardPath('T-001', name))).toEqual([
      { kind: 'board', name: 'direction-dense', url: '/tasks/T-001/boards/direction-dense' },
      { kind: 'board', name: 'direction-airy', url: '/tasks/T-001/boards/direction-airy' },
      { kind: 'board', name: 'states', url: '/tasks/T-001/boards/states' },
    ]);
  });

  it('links only the canvas once it is published', () => {
    expect(gateBoardLinks(GateFixture.boardsGate('plan', CANVAS), name => name)).toEqual([
      { kind: 'canvas', url: CANVAS },
    ]);
  });

  it('links nothing for a gate without boards', () => {
    expect(gateBoardLinks(GateFixture.validGate(), name => name)).toEqual([]);
  });
});
