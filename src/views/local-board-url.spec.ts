import { describe, expect, it } from 'vitest';

import { localBoardUrl } from './local-board-url.js';

const BOARD = { taskId: 'T-001', taskDir: '/repo/my tasks/T-001', name: 'direction-dense' };

describe('localBoardUrl', () => {
  it('points at the live web server', () => {
    expect(localBoardUrl(BOARD, 'http://127.0.0.1:4100/')).toBe(
      'http://127.0.0.1:4100/tasks/T-001/boards/direction-dense'
    );
  });

  it('points at the file without one', () => {
    expect(localBoardUrl(BOARD, undefined)).toBe('file:///repo/my%20tasks/T-001/design/direction-dense.dc.html');
  });
});
