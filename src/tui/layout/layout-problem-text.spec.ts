import { describe, expect, it } from 'vitest';

import { layoutProblemLine } from './layout-problem-text.js';

describe('layoutProblemLine', () => {
  it('names the file, the first issue and what shows instead', () => {
    const issues = [
      { path: 'dashboard.ratio', message: 'too big' },
      { path: 'taskView', message: 'missing' },
    ];

    expect(layoutProblemLine({ file: '/home/me/fac/ui.yml', issues, shown: 'last-valid' })).toBe(
      'Invalid layout in ui.yml; showing the last valid layout. Run fac layout show. First problem: dashboard.ratio: too big'
    );
  });

  it('leaves out the path of an issue with the whole file', () => {
    const issues = [{ path: '', message: 'expected a mapping' }];

    expect(layoutProblemLine({ file: 'ui.yml', issues, shown: 'default' })).toBe(
      'Invalid layout in ui.yml; showing the default layout. Run fac layout show. First problem: expected a mapping'
    );
  });
});
