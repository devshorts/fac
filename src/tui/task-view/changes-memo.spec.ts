import { describe, expect, it, vi } from 'vitest';

import { FactoryError } from '../../engine/errors.js';
import { agentRun, EMPTY_CHANGE_SET, taskView } from '../../testing/fake-factory-app.js';
import type { ChangeSet } from '../../views/changed-files.js';
import { ChangesMemo, type ChangesRequest } from './changes-memo.js';

const RUN = agentRun('001-build', { stage: 'build', persona: 'builder', startedAt: '2026-01-01T10:00:00.000Z' });
const REQUEST: ChangesRequest = { view: taskView('T-001', { status: 'running', runs: [RUN] }), head: 'abc', refresh: 0 };

function countingApp() {
  return { changeSet: vi.fn<(taskId: string) => ChangeSet>(() => EMPTY_CHANGE_SET) };
}

describe('ChangesMemo', () => {
  it('reads git once for the same request', () => {
    const app = countingApp();
    const memo = new ChangesMemo();

    memo.read(app, REQUEST);
    const again = memo.read(app, { ...REQUEST });

    expect(again).toBe(EMPTY_CHANGE_SET);
    expect(app.changeSet).toHaveBeenCalledExactlyOnceWith('T-001');
  });

  it.each<{ name: string; next: Partial<ChangesRequest> }>([
    { name: 'the refresh count changes', next: { refresh: 1 } },
    { name: 'HEAD moves', next: { head: 'def' } },
    { name: 'a run ends', next: { view: taskView('T-001', { status: 'running', runs: [{ ...RUN, endedAt: '2026-01-01T11:00:00.000Z' }] }) } },
    { name: 'the task changes', next: { view: taskView('T-002', { status: 'running', runs: [RUN] }) } },
  ])('reads git again when $name', ({ next }) => {
    const app = countingApp();
    const memo = new ChangesMemo();

    memo.read(app, REQUEST);
    memo.read(app, { ...REQUEST, ...next });

    expect(app.changeSet).toHaveBeenCalledTimes(2);
  });

  it('reads git again after forget', () => {
    const app = countingApp();
    const memo = new ChangesMemo();

    memo.read(app, REQUEST);
    memo.forget();
    memo.read(app, REQUEST);

    expect(app.changeSet).toHaveBeenCalledTimes(2);
  });

  it('keeps a git failure until the next read', () => {
    const error = new FactoryError('fatal: bad object');
    const app = countingApp();
    app.changeSet.mockImplementation(() => {
      throw error;
    });
    const memo = new ChangesMemo();

    expect(memo.read(app, REQUEST)).toBe(error);
    expect(memo.read(app, REQUEST)).toBe(error);
    expect(app.changeSet).toHaveBeenCalledOnce();
  });
});
