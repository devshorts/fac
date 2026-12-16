import { describe, expect, it, vi } from 'vitest';

import { FactoryPaths } from '../paths/factory-paths.js';
import { FakeFactoryApp } from './fake-factory-app.js';

function fakeApp(): FakeFactoryApp {
  return new FakeFactoryApp(new FactoryPaths('/nowhere'), []);
}

describe('FakeFactoryApp', () => {
  it('names an unsupplied method when it is called', () => {
    const app = fakeApp();

    expect(() => app.prBody('T-001')).toThrow(/\bprBody\b/);
  });

  it('throws at once from an unsupplied async method', () => {
    const app = fakeApp();

    expect(() => app.drive('T-001')).toThrow(/\bdrive\b/);
  });

  it('lets a spec supply a method', () => {
    const app = fakeApp();
    vi.spyOn(app, 'prBody').mockReturnValue('body');

    expect(app.prBody('T-001')).toBe('body');
  });

  it('can be the value of a promise', async () => {
    const app = fakeApp();

    expect(await Promise.resolve(app)).toBe(app);
  });
});
