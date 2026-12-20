import { describe, expect, it } from 'vitest';

import type { InboxEvent, RunRecord } from '../tasks/task-state.js';
import type { CommandFailure, RunExplanations } from './run-explanations.js';

import { NEW_SESSION_NOTE } from '../tasks/new-session-note.js';
import { taskView, type TaskViewOptions } from '../testing/fake-factory-app.js';
import { RunTimes } from '../testing/run-times.js';
import { type TastingOptions, TastingWorkflow } from '../testing/tasting-workflow.js';
import { explainRuns } from './run-explanations.js';

interface Scene extends Partial<TaskViewOptions> {
  readonly runs: RunRecord[];
  readonly events?: readonly InboxEvent[];
  readonly workflow?: TastingOptions;
  /** By run id. */
  readonly failures?: Readonly<Record<string, CommandFailure>>;
  /** By run id. */
  readonly feedback?: Readonly<Record<string, string>>;
  /** By run id. */
  readonly blocked?: Readonly<Record<string, string>>;
}

const { run, iso } = RunTimes;

/** The explanations of a task in the cook, taste, plate, serve workflow. */
function explained({ events = [], workflow, failures, feedback, blocked, ...task }: Scene): RunExplanations {
  return explainRuns({
    view: taskView('T-001', { status: 'running', stage: 'cook', ...task }),
    config: new TastingWorkflow(workflow).config(),
    events,
    now: RunTimes.at(1000),
    logs: {
      commandFailure: ({ runId }) => failures?.[runId] ?? {},
      feedback: ({ runId }) => feedback?.[runId],
      blockedReason: ({ runId }) => blocked?.[runId],
    },
  });
}

function cooked(from: number, to: number, record: Partial<RunRecord> = {}): RunRecord {
  return run({ stage: 'cook', persona: 'chef', from, to, ...record });
}

function tasted(persona: string, [from, to]: readonly [number, number], record: Partial<RunRecord> = {}): RunRecord {
  return run({ stage: 'taste', persona, round: 1, verdict: 'pass', from, to, ...record });
}

const PLATE_FAILED = run({ stage: 'plate', from: 60, to: 70, exitCode: 1 });

describe('explainRuns outcomes', () => {
  it('tells an agent error, a failed verdict, a stop and a run in progress apart', () => {
    const runs = explained({
      events: [{ type: 'stop', at: iso(35) }],
      runs: [
        cooked(0, 10, { exitCode: 2 }),
        tasted('heat', [10, 20], { verdict: 'fail' }),
        cooked(30, 35, { exitCode: 143 }),
        run({ stage: 'cook', persona: 'chef', from: 40 }),
      ],
    });

    expect(runs['cook-chef-0']).toMatchObject({ outcome: 'error', reason: 'exited with code 2' });
    expect(runs['taste-heat-10']).toMatchObject({ outcome: 'failed', reason: 'verdict FAIL' });
    expect(runs['cook-chef-30']?.outcome).toBe('stopped');
    expect(runs['cook-chef-30']).not.toHaveProperty('reason');
    expect(runs['cook-chef-40']?.outcome).toBe('running');
  });

  it('gives a failed command its exit code and last line, or its BLOCKED: reason', () => {
    const again = run({ stage: 'plate', from: 80, to: 90, exitCode: 1 });

    const runs = explained({
      runs: [PLATE_FAILED, again],
      failures: { 'plate-60': { lastLine: 'no clean plate' }, 'plate-80': { blocked: 'no plates', lastLine: 'x' } },
    });

    expect(runs['plate-60']).toMatchObject({ outcome: 'failed', reason: 'exited with code 1: no clean plate' });
    expect(runs['plate-80']).toMatchObject({ outcome: 'failed', reason: 'blocked: no plates' });
  });

  it('gives the failure of a scope run to that run alone', () => {
    const explainedRuns = explained({
      stage: 'taste',
      runs: [tasted('salt', [0, 10]), tasted('salt', [0, 20], { scope: 'a/b', runId: 'scoped' })],
      lastFailure: { stage: 'taste', reason: 'salt for a/b did not write salt.a+b.md', context: '' },
    });

    expect(explainedRuns.scoped).toMatchObject({ outcome: 'failed', reason: 'did not write salt.a+b.md' });
    expect(explainedRuns['taste-salt-0']?.outcome).toBe('passed');
  });

  it('counts an agent that blocked the task or left out a file as failed', () => {
    const blocked = explained({ runs: [cooked(0, 10)], blocked: { 'cook-chef-0': 'no salt left' } });

    const unwritten = explained({
      stage: 'taste',
      runs: [tasted('salt', [0, 10]), tasted('heat', [10, 20])],
      lastFailure: { stage: 'taste', reason: 'salt did not write salt.md', context: '' },
    });

    expect(blocked['cook-chef-0']).toMatchObject({ outcome: 'failed', reason: 'blocked: no salt left' });
    expect(unwritten['taste-salt-0']).toMatchObject({ outcome: 'failed', reason: 'did not write salt.md' });
    expect(unwritten['taste-heat-10']?.outcome).toBe('passed');
  });

  it('keeps the failure of a run that fails while a pause is pending', () => {
    const runs = explained({
      events: [
        { type: 'pause', at: iso(5), source: 'skill' },
        { type: 'pause', at: iso(65), source: 'skill' },
      ],
      runs: [cooked(0, 10, { exitCode: 2 }), PLATE_FAILED],
      failures: { 'plate-60': { lastLine: 'cracked' } },
    });

    expect(runs['plate-60']).toMatchObject({ outcome: 'failed', reason: 'exited with code 1: cracked' });
    expect(runs['cook-chef-0']).toMatchObject({ outcome: 'error', reason: 'exited with code 2' });
  });

  it('says why a stage was skipped', () => {
    const skipped = run({
      stage: 'serve',
      kind: 'skipped',
      from: 0,
      to: 0,
      skipReason: 'size small is not in [large]',
    });

    expect(explained({ runs: [skipped] })).toEqual({
      'serve-0': { outcome: 'skipped', reason: 'size small is not in [large]' },
    });
  });
});

describe('explainRuns causes', () => {
  it('calls the first run of each stage, its setup and its other personas a first run', () => {
    const runs = explained({
      runs: [
        run({ stage: 'cook', kind: 'setup', from: 0, to: 5 }),
        cooked(5, 10),
        tasted('salt', [10, 20]),
        tasted('heat', [20, 30]),
      ],
    });

    expect(Object.values(runs).map(({ cause }) => cause?.kind)).toEqual(['first', 'first', 'first', 'first']);
  });

  it('gives the findings a send-back delivered, and says which stage came before the next round', () => {
    const runs = explained({
      runs: [
        cooked(0, 10),
        tasted('salt', [10, 20]),
        tasted('heat', [20, 30], { verdict: 'fail' }),
        cooked(30, 40),
        tasted('salt', [40, 50], { round: 2 }),
      ],
      feedback: {
        'cook-chef-30': '## salt.md\n\nFine.\n\nheat verdict FAIL\n\n## heat.md\n\n## Findings\n\n- Too hot\n',
      },
    });

    expect(runs['cook-chef-30']?.cause).toEqual({
      kind: 'sent-back',
      stage: 'taste',
      reason: 'heat verdict FAIL',
      findings: ['- Too hot'],
    });

    expect(runs['taste-salt-40']?.cause).toEqual({ kind: 'follows', stage: 'cook' });
  });

  it('names the failed command and the conflicting files behind a send-back', () => {
    const runs = [cooked(0, 60), PLATE_FAILED, cooked(70, 80)];

    const failed = explained({ runs, failures: { 'plate-60': { lastLine: 'cracked' } } });

    const conflict = explained({
      runs,
      failures: { 'plate-60': { conflictFiles: ['a.ts', 'b.ts'], lastLine: 'b.ts' } },
    });

    expect(failed['cook-chef-70']?.cause).toEqual({
      kind: 'sent-back',
      stage: 'plate',
      reason: 'exited with code 1: cracked',
      findings: [],
    });

    expect(conflict['plate-60']).toMatchObject({ outcome: 'conflict', reason: 'conflicting files: a.ts, b.ts' });
    expect(conflict['cook-chef-70']?.cause).toEqual({ kind: 'conflict-fix', stage: 'plate', files: ['a.ts', 'b.ts'] });
  });

  it.each<{ name: string; event: InboxEvent; cause: object }>([
    {
      name: 'a reply',
      event: { type: 'reply', stage: 'cook', text: 'Less salt', at: iso(15) },
      cause: { kind: 'reply', text: 'Less salt' },
    },
    { name: 'a resume', event: { type: 'resume', at: iso(15) }, cause: { kind: 'resume' } },
  ])('names $name between two runs of a stage', ({ event, cause }) => {
    const runs = explained({ runs: [cooked(0, 10), cooked(20, 30)], events: [event] });

    expect(runs['cook-chef-20']?.cause).toEqual(cause);
  });

  it('tells a resume from an earlier stage from a send-back', () => {
    const runs = explained({
      runs: [cooked(0, 60), PLATE_FAILED, cooked(90, 100)],
      events: [{ type: 'resume', from: 'cook', at: iso(80) }],
    });

    expect(runs['cook-chef-90']?.cause).toEqual({ kind: 'resume', from: 'cook' });
  });

  it('does not credit a resume from a stage the task did not go to', () => {
    const runs = explained({
      runs: [cooked(0, 60), PLATE_FAILED, run({ stage: 'plate', from: 90, to: 95 })],
      events: [
        { type: 'resume', at: iso(80) },
        { type: 'resume', from: 'cook', at: iso(81) },
      ],
    });

    expect(runs['plate-90']?.cause).toEqual({ kind: 'resume' });
  });

  it('gives a message sent after the run', () => {
    const runs = explained({
      runs: [cooked(0, 10), cooked(20, 30, { newInput: 'chat' })],
      events: [{ type: 'message', text: 'Why basil?', at: iso(15) }],
    });

    expect(runs['cook-chef-20']?.cause).toEqual({ kind: 'message', text: 'Why basil?' });
  });

  it('adds the escalation step to a send-back', () => {
    const runs = explained({
      runs: [
        cooked(0, 10),
        tasted('salt', [10, 20]),
        tasted('heat', [20, 30], { verdict: 'fail' }),
        cooked(30, 40, { escalatedAfter: 1 }),
      ],
    });

    expect(runs['cook-chef-30']?.cause).toMatchObject({ kind: 'sent-back', escalatedAfter: 1 });
  });

  it('explains a new round from every persona of the round before', () => {
    const runs = explained({
      stage: 'taste',
      runs: [
        tasted('salt', [0, 10], { verdict: 'fail' }),
        tasted('heat', [10, 20]),
        tasted('salt', [20, 30], { round: 2 }),
      ],
    });

    expect(runs['taste-salt-20']?.cause).toEqual({ kind: 'retry', after: 'failed', reason: 'salt verdict FAIL' });
  });

  it('gives a run in a new session the cause of the attempt before it', () => {
    const runs = explained({
      runs: [cooked(0, 10), cooked(20, 30), cooked(30, 40, { note: NEW_SESSION_NOTE })],
      events: [{ type: 'reply', stage: 'cook', text: 'Less salt', at: iso(15) }],
    });

    expect(runs['cook-chef-30']?.cause).toEqual({ kind: 'reply', text: 'Less salt' });
  });

  it('calls a repeat on the same model a retry while the escalation step is not reached', () => {
    const runs = explained({
      runs: [cooked(0, 10, { exitCode: 1 }), cooked(20, 30)],
      workflow: { cook: { escalate: [{ after: 2, model: 'opus' }] } },
    });

    expect(runs['cook-chef-20']?.cause).toEqual({ kind: 'retry', after: 'error', reason: 'exited with code 1' });
  });

  it('calls a repeat an escalation step when its run records a new step', () => {
    const runs = explained({
      runs: [
        cooked(0, 10, { exitCode: 1 }),
        cooked(20, 30, { exitCode: 1, escalatedAfter: 1 }),
        cooked(40, 50, { escalatedAfter: 1 }),
      ],
    });

    expect(runs['cook-chef-20']?.cause).toEqual({ kind: 'escalation', reason: 'exited with code 1' });
    expect(runs['cook-chef-40']?.cause).toEqual({ kind: 'retry', after: 'error', reason: 'exited with code 1' });
  });

  it('names the escalation of the one persona of a round that escalates', () => {
    const runs = explained({
      stage: 'taste',
      workflow: { entries: { heat: { escalate: [{ after: 1, model: 'opus' }] } } },
      runs: [
        tasted('salt', [0, 10], { verdict: 'fail' }),
        tasted('heat', [10, 20]),
        tasted('salt', [20, 30], { round: 2 }),
        tasted('heat', [30, 40], { round: 2, escalatedAfter: 1 }),
      ],
    });

    expect(runs['taste-salt-20']?.cause).toEqual({ kind: 'retry', after: 'failed', reason: 'salt verdict FAIL' });
    expect(runs['taste-heat-30']?.cause).toEqual({ kind: 'escalation', reason: 'salt verdict FAIL' });
  });
});
