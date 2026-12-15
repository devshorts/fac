import { describe, expect, it } from 'vitest';

import { WorkflowSchema } from '../config/schema.js';
import { taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import {
  gateKeyFile,
  queueMarkers,
  sessionResumeCommandLine,
  shellQuote,
  sizeDetailLabel,
  sizeLabel,
  stagePersona,
  waitingLabel,
} from './task-labels.js';

describe('sessionResumeCommandLine', () => {
  it('quotes only the words that need it', () => {
    expect(shellQuote('--resume')).toBe('--resume');
    expect(shellQuote("it's here")).toBe(`'it'\\''s here'`);
  });

  it('changes into the worktree before resuming', () => {
    const line = sessionResumeCommandLine({
      argv: ['claude', '--resume', 'abc-123', '--name', 'fac T-001 plan (planner)'],
      cwd: '/repo/.factory/worktrees/T-001',
      sessionName: 'fac T-001 plan (planner)',
    });

    expect(line).toBe("cd /repo/.factory/worktrees/T-001 && claude --resume abc-123 --name 'fac T-001 plan (planner)'");
  });
});

describe('gateKeyFile', () => {
  const config = tuiTestConfig();

  it('is the last file the stage persona writes', () => {
    expect(gateKeyFile(config, 'synthesize')).toBe('questions.md');
    expect(gateKeyFile(config, 'design')).toBe('design.md');
    expect(gateKeyFile(config, 'plan')).toBe('plan.md');
  });

  it('is undefined for unknown and command stages', () => {
    const withCommand = {
      ...config,
      workflow: WorkflowSchema.parse({ stages: [{ name: 'ci', description: 'CI', run: 'true' }] }),
    };

    expect(gateKeyFile(config, 'nope')).toBeUndefined();
    expect(gateKeyFile(withCommand, 'ci')).toBeUndefined();
  });
});

describe('stagePersona', () => {
  it('names the persona and runner of a persona stage', () => {
    expect(stagePersona(tuiTestConfig(), 'design')).toEqual({ persona: 'designer', runner: 'claude' });
    expect(stagePersona(tuiTestConfig(), 'nope')).toBeUndefined();
  });

  it('carries the persona model when it sets one', () => {
    const config = tuiTestConfig();
    const designer = config.personas.get('designer');
    if (designer === undefined) throw new Error('fixture has a designer');
    const withModel = { ...config, personas: new Map([...config.personas, ['designer', { ...designer, model: 'opus' }]]) };

    expect(stagePersona(withModel, 'design')).toEqual({ persona: 'designer', runner: 'claude', model: 'opus' });
  });
});

describe('waitingLabel', () => {
  it.each([
    ['running task', taskView('T-001', { status: 'running' }), undefined, undefined],
    ['stale driver', taskView('T-001', { status: 'running', stale: true }), undefined, 'stale driver'],
    ['blocked', taskView('T-001', { status: 'blocked' }), undefined, 'blocked'],
    ['failed', taskView('T-001', { status: 'failed' }), undefined, 'failed'],
    ['questions', taskView('T-001', { status: 'awaiting_gate', stage: 'synthesize' }), 'questions.md', 'answer questions'],
    ['design', taskView('T-001', { status: 'awaiting_gate', stage: 'design' }), 'design.md', 'review design'],
    ['plan', taskView('T-001', { status: 'awaiting_gate', stage: 'plan' }), 'plan.md', 'approve plan'],
    ['onboarding', taskView('T-001', { status: 'awaiting_gate', stage: 'propose' }), 'onboarding.md', 'review onboarding'],
    ['no key file', taskView('T-001', { status: 'awaiting_gate', stage: 'merge' }), undefined, 'approve merge'],
  ])('%s', (_name, view, keyFile, expected) => {
    expect(waitingLabel(view, keyFile)).toBe(expected);
  });
});

describe('size labels', () => {
  it.each([
    ['given', taskView('T-001', { status: 'ready', size: { value: 'small', source: 'given' } }), 'small', 'small (set by --size)'],
    ['signal', taskView('T-001', { status: 'ready', size: { value: 'medium', source: 'signal' } }), 'medium', 'medium (chosen at intake)'],
    ['unsized', taskView('T-001', { status: 'ready' }), '-', '-'],
  ])('%s', (_name, view, short, detail) => {
    expect(sizeLabel(view)).toBe(short);
    expect(sizeDetailLabel(view)).toBe(detail);
  });
});

describe('queueMarkers', () => {
  it.each([
    { name: 'an eligible task', entry: { waitsFor: [] }, expected: [] },
    { name: 'a waiting task', entry: { waitsFor: ['T-008', 'T-009'] }, expected: ['waits for T-008, T-009'] },
    { name: 'a task held without a reason', entry: { waitsFor: [], hold: { source: 'cli' as const } }, expected: ['held by cli'] },
    {
      name: 'a waiting task held with a reason',
      entry: { waitsFor: ['T-008'], hold: { source: 'skill' as const, reason: 'waits for T-011' } },
      expected: ['waits for T-008', 'held by skill: waits for T-011'],
    },
  ])('describes $name', ({ entry, expected }) => {
    expect(queueMarkers(entry)).toEqual(expected);
  });
});
