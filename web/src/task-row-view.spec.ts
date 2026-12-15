import { describe, expect, it } from 'vitest';

import { taskView } from '../../src/testing/fake-factory-app.js';
import { pillLabel, statusTone } from './task-row-view.js';

describe('task row pill', () => {
  it('shows a cancelled task as a muted "cancelled" pill', () => {
    const view = taskView('T-001', { status: 'cancelled' });

    expect(pillLabel(view)).toBe('cancelled');
    expect(statusTone(view)).toBe('muted');
  });
});
