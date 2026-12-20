import { describe, expect, it } from 'vitest';

import { controlPaneSize } from './control-pane.js';

describe('controlPaneSize', () => {
  it('takes the tab bar off the window', () => {
    const size = controlPaneSize(80, 24);

    expect(size).toEqual({ columns: 80, rows: 23 });
  });

  it('keeps at least one row', () => {
    const size = controlPaneSize(80, 1);

    expect(size.rows).toBe(1);
  });
});
