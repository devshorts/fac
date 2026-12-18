import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { TempRepoInput } from '../../testing/temp-repo.js';

import { ClaudeStubHarness } from '../../testing/claude-stub-harness.js';
import { processGroupMembers } from '../../testing/live/process-group-probe.js';
import { installDriverSignalHandlers } from './driver.js';

const TASTERS = ['salt', 'heat'];

/** A kitchen whose two tasters share one stage and whose every agent is a process of the stub claude. */
const KITCHEN: TempRepoInput = {
  workflow: {
    stages: [{ name: 'taste', description: 'Taste the dish', personas: TASTERS.map(persona => ({ persona })) }],
  },
  personas: TASTERS.map(name => ({ name, description: `Checks ${name}`, prompt: name, verdict: true })),
};

const failBusy = () => {
  throw new Error('state is busy');
};

describe('TaskDriver.interrupt', () => {
  it.each([
    { name: 'load', breakStore: (h: ClaudeStubHarness) => vi.spyOn(h.store, 'load').mockImplementationOnce(failBusy) },
    { name: 'save', breakStore: (h: ClaudeStubHarness) => vi.spyOn(h.store, 'save').mockImplementationOnce(failBusy) },
  ])('kills every agent and releases the lock when the $name of the park fails', async ({ breakStore }) => {
    const h = ClaudeStubHarness.create(KITCHEN);
    const task = h.newTask();
    const driver = h.driver();
    const driving = h.drive(task.id, driver);
    const pids = await h.waitForPids(2);

    breakStore(h);
    await expect(driver.interrupt()).rejects.toThrow('state is busy');

    expect(pids.flatMap(pid => processGroupMembers(pid))).toEqual([]);
    expect(h.store.isDriverAlive(task.id)).toBe(false);

    await driving;
    expect(h.startedPids()).toEqual(pids);
  });
});

describe('installDriverSignalHandlers', () => {
  it('reports a failed interrupt before it exits', async () => {
    const calls: (string | number)[] = [];

    const uninstall = installDriverSignalHandlers(
      { interrupt: () => Promise.reject(new Error('state is busy')) },
      { signals: ['SIGUSR2'], exit: code => calls.push(code), report: line => calls.push(line) }
    );

    onTestFinished(uninstall);

    process.emit('SIGUSR2');

    await vi.waitFor(() => {
      expect(calls).toEqual(['interrupt failed: state is busy', 130]);
    });
  });
});
