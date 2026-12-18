import { describe, expect, it } from 'vitest';

import { commandRun, taskView } from '../testing/fake-factory-app.js';
import { GateFixture } from '../testing/gate-fixture.js';
import {
  type AttentionSources,
  buildAttention,
  failureEvidence,
  findingsLines,
  STDERR_LINES,
} from './task-attention.js';

const FINDINGS = [
  '# Review',
  '',
  '## Earlier findings',
  'old',
  '',
  '## Findings',
  ...[1, 2, 3, 4, 5, 6, 7].map(n => `${n}. finding ${n}`),
  '',
  '## Summary',
  'done',
];

const FIRST_FINDINGS = ['1. finding 1', '2. finding 2', '3. finding 3', '4. finding 4', '5. finding 5'];

function stderr(text: string): string {
  return JSON.stringify({ stream: 'stderr', text });
}

function stdout(text: string): string {
  return JSON.stringify({ stream: 'stdout', text });
}

function sources(overrides: Partial<AttentionSources> & Pick<AttentionSources, 'view'>): AttentionSources {
  return { stageMarkdown: [], commandLog: [], gateJson: undefined, ...overrides };
}

describe('findingsLines', () => {
  it('takes the first non-blank lines under the Findings heading, trimmed', () => {
    const markdown = [
      '## Findings',
      '1. high, a.ts: broken',
      '   continued here',
      '',
      '2. low, b.ts',
      '## Summary',
      'x',
    ].join('\n');

    expect(findingsLines(markdown, 5)).toEqual(['1. high, a.ts: broken', 'continued here', '2. low, b.ts']);
  });

  it('stops at max lines and skips headings with other names', () => {
    expect(findingsLines(FINDINGS.join('\n'), 5)).toEqual(FIRST_FINDINGS);
  });

  it('keeps deeper headings inside the section and reads undefined without one', () => {
    expect(findingsLines('## Findings\n### High\n- one\n# Next\n- two', 5)).toEqual(['### High', '- one']);
    expect(findingsLines('# Review\nAll good.', 5)).toBeUndefined();
  });
});

describe('failureEvidence', () => {
  it('prefers the findings of the stage file that has them', () => {
    const evidence = failureEvidence({
      stageMarkdown: [
        { source: 'notes.md', text: 'no findings here' },
        { source: 'structure.md', text: FINDINGS.join('\n') },
      ],
      commandLog: [stderr('ignored')],
    });

    expect(evidence).toEqual({ kind: 'findings', files: [{ file: 'structure.md', lines: FIRST_FINDINGS }] });
  });

  it('lists every stage file that has findings, each with its own line limit', () => {
    const evidence = failureEvidence({
      stageMarkdown: [
        { source: 'salt.md', text: FINDINGS.join('\n') },
        { source: 'sour.md', text: '# Sour\n\n## Findings\n' },
        { source: 'heat.md', text: '## Findings\n1. too hot' },
      ],
      commandLog: [],
    });

    expect(evidence).toEqual({
      kind: 'findings',
      files: [
        { file: 'salt.md', lines: FIRST_FINDINGS },
        { file: 'heat.md', lines: ['1. too hot'] },
      ],
    });
  });

  it('lists the files after a rebase conflict line', () => {
    const evidence = failureEvidence({
      stageMarkdown: [],
      commandLog: [
        stdout('Fetching origin'),
        stderr('CONFLICT (content): Merge conflict in src/a.ts'),
        stderr('resolve this rebase conflict only; change nothing else'),
        stderr('rebase conflict: factory/T-001 does not rebase cleanly onto origin/main; conflicting files:'),
        stderr('src/a.ts'),
        stderr('src/b.ts'),
        stderr('commits on origin/main since the merge base:'),
        stderr('abc1234 other task'),
      ],
    });

    expect(evidence).toEqual({ kind: 'conflicts', files: ['src/a.ts', 'src/b.ts'] });
  });

  it('falls back to the last stderr lines, splitting multi-line text', () => {
    const log = [
      stdout('out'),
      ...[1, 2, 3, 4, 5, 6].map(n => stderr(`err ${n}`)),
      stdout('more out'),
      stderr('err 7\nerr 8'),
    ];

    expect(failureEvidence({ stageMarkdown: [], commandLog: log })).toEqual({
      kind: 'stderr',
      lines: ['err 4', 'err 5', 'err 6', 'err 7', 'err 8'],
    });

    expect(STDERR_LINES).toBe(5);
  });

  it('leaves out the BLOCKED line, which the reason already shows', () => {
    const blocked = stderr('BLOCKED: nothing to push: factory/T-001 has no commits ahead of main');

    expect(failureEvidence({ stageMarkdown: [], commandLog: [blocked] })).toEqual({ kind: 'none' });

    expect(failureEvidence({ stageMarkdown: [], commandLog: [stderr('hook failed'), blocked] })).toEqual({
      kind: 'stderr',
      lines: ['hook failed'],
    });
  });

  it('has no evidence without findings or stderr', () => {
    expect(failureEvidence({ stageMarkdown: [], commandLog: [stdout('fine')] })).toEqual({ kind: 'none' });
  });
});

describe('buildAttention', () => {
  it('names the stage, loops and reason of a blocked task', () => {
    const view = taskView('T-001', {
      status: 'blocked',
      stage: 'structure',
      note: 'structure failed (failed 3 times)',
    });

    const blocked = { ...view, task: { ...view.task, loops: { structure: 3 } } };

    const attention = buildAttention(
      sources({ view: blocked, stageMarkdown: [{ source: 'structure.md', text: FINDINGS.join('\n') }] })
    );

    expect(attention).toMatchObject({
      kind: 'stopped',
      status: 'blocked',
      stage: 'structure',
      loops: 3,
      reason: 'structure failed (failed 3 times)',
    });

    expect(attention.kind === 'stopped' && attention.evidence.kind).toBe('findings');
  });

  it('says the stage and status when a failed task has no note', () => {
    const run = commandRun('r1', { stage: 'pr', startedAt: '2026-01-01T10:00:00.000Z', exitCode: 1 });
    const view = taskView('T-001', { status: 'failed', stage: 'pr', runs: [run] });

    expect(buildAttention(sources({ view, commandLog: [stderr('boom')] }))).toEqual({
      kind: 'stopped',
      status: 'failed',
      stage: 'pr',
      loops: 0,
      reason: 'pr failed',
      evidence: { kind: 'stderr', lines: ['boom'] },
    });
  });

  it('reads the gate questions of an awaiting task', () => {
    const view = taskView('T-001', { status: 'awaiting_gate', stage: 'plan' });

    expect(buildAttention(sources({ view, gateJson: GateFixture.validGateFile('plan') }))).toEqual({
      kind: 'gate',
      stage: 'plan',
      gate: GateFixture.validGate('plan'),
    });
  });

  it.each([
    { why: 'whose gate fac holds', flag: { gateHeldByFac: true as const } },
    { why: 'whose beforeGate command failed', flag: { beforeGateFailed: true as const } },
  ])('carries the note of an awaiting task $why', ({ flag }) => {
    const view = taskView('T-001', {
      status: 'awaiting_gate',
      stage: 'plan',
      note: 'Approve. Over the cap.',
      ...flag,
    });

    expect(buildAttention(sources({ view, gateJson: GateFixture.validGateFile('plan') }))).toMatchObject({
      kind: 'gate',
      note: 'Approve. Over the cap.',
    });
  });

  it('describes why the gate could not be read, keeping the note', () => {
    const view = taskView('T-001', {
      status: 'awaiting_gate',
      stage: 'plan',
      note: 'Approve or reply to continue past "plan"',
    });

    expect(buildAttention(sources({ view }))).toEqual({
      kind: 'gate-unread',
      stage: 'plan',
      problem: 'gate.json is missing',
      note: 'Approve or reply to continue past "plan"',
    });
  });

  it('names the open dependencies of a waiting task, and nothing once none is open', () => {
    const view = taskView('T-003', {
      status: 'awaiting_tasks',
      waitsFor: ['T-001', 'T-002'],
      ended: { cancelled: ['T-002'] },
    });

    expect(buildAttention(sources({ view }))).toEqual({
      kind: 'dependencies',
      waitsFor: ['T-001', 'T-002'],
      ended: { cancelled: ['T-002'], split: [] },
    });

    expect(buildAttention(sources({ view: { ...view, waitsFor: [], ended: { cancelled: [], split: [] } } }))).toEqual({
      kind: 'none',
    });
  });

  it('says what holds a waiting task', () => {
    const view = taskView('T-130', { status: 'awaiting_tasks', stageHold: { taskId: 'T-126', reason: 'conflict' } });

    expect(buildAttention(sources({ view }))).toEqual({
      kind: 'held',
      hold: { taskId: 'T-126', reason: 'conflict' },
      stage: 'plan',
    });
  });

  it('needs nothing from a held task, whose status says it', () => {
    const view = taskView('T-001', { status: 'brainstorming', stage: 'plan' });

    expect(buildAttention(sources({ view }))).toEqual({ kind: 'none' });
  });

  it('marks an answered task that waits for a free slot', () => {
    const view = taskView('T-001', { status: 'awaiting_gate', waitsForSlot: true });

    expect(buildAttention(sources({ view }))).toEqual({ kind: 'slot' });
  });

  it('marks a stale driver and needs nothing from a running or done task', () => {
    expect(buildAttention(sources({ view: taskView('T-001', { status: 'running', stale: true }) }))).toEqual({
      kind: 'stale',
    });

    expect(buildAttention(sources({ view: taskView('T-001', { status: 'running' }) }))).toEqual({ kind: 'none' });
    expect(buildAttention(sources({ view: taskView('T-001', { status: 'done' }) }))).toEqual({ kind: 'none' });
    expect(buildAttention(sources({ view: taskView('T-001', { status: 'cancelled' }) }))).toEqual({ kind: 'none' });
  });
});
