import { describe, expect, it } from 'vitest';

import type { TaskView } from '../../engine/engine-contracts.js';
import { agentRun, taskView } from '../../testing/fake-factory-app.js';
import { GateFixture, STORE_QUESTION } from '../../testing/gate-fixture.js';
import type { ChangeSize } from '../../views/change-size.js';
import type { TaskArtifacts } from '../../views/task-artifacts.js';
import { EMPTY_EDITOR } from '../line-editor.js';
import { lineText } from '../text/styled-text.js';
import { detailPaneLines, type DetailPaneRequest, type PaneInternals } from './detail-pane-lines.js';

const NOW = new Date('2026-01-01T10:32:00.000Z');
const PR_URL = 'https://github.com/acme/app/pull/6';
const NO_ARTIFACTS: TaskArtifacts = { pullRequest: undefined, links: [] };
const FINDINGS = ['1. high, src/a.ts: a long finding about the structure', '2. medium, src/b.ts', '3. low', '4. low', '5. low'];
const INTERNALS: PaneInternals = { resumeCommand: 'cd /repo && claude --resume abc', files: ['brief.md', 'plan.md'], nextFile: 'brief.md' };

function viewAt(status: TaskView['task']['status'], stage: string): TaskView {
  const runs = [agentRun('r1', { stage, persona: 'agent', startedAt: '2026-01-01T10:05:00.000Z' })];
  return taskView('T-001', { status, stage, runs, size: { value: 'medium', source: 'given' } });
}

function request(overrides: Partial<DetailPaneRequest> & Pick<DetailPaneRequest, 'view' | 'attention'>): DetailPaneRequest {
  return {
    prompt: { draft: EMPTY_EDITOR, focused: false },
    changeSize: undefined,
    decisions: [],
    artifacts: NO_ARTIFACTS,
    now: NOW,
    internals: undefined,
    width: 80,
    ...overrides,
  };
}

function texts(paneRequest: DetailPaneRequest): string[] {
  return detailPaneLines(paneRequest).map(lineText);
}

const STATES: Record<string, DetailPaneRequest> = {
  'blocked by structure review': request({
    view: viewAt('blocked', 'structure'),
    attention: {
      kind: 'stopped',
      status: 'blocked',
      stage: 'structure',
      loops: 3,
      reason: 'structure failed (failed 3 times)',
      evidence: { kind: 'findings', file: 'structure.md', lines: FINDINGS },
    },
  }),
  'blocked by rebase conflict': request({
    view: viewAt('blocked', 'merge'),
    attention: {
      kind: 'stopped',
      status: 'blocked',
      stage: 'merge',
      loops: 1,
      reason: 'merge failed (failed 2 times)',
      evidence: { kind: 'conflicts', files: ['src/tui/dashboard/very/long/path/to/a/conflicting-file.ts', 'src/b.ts'] },
    },
  }),
  'awaiting a gate with questions': request({
    view: viewAt('awaiting_gate', 'plan'),
    attention: { kind: 'gate', stage: 'plan', gate: GateFixture.validGate('plan') },
    decisions: ['Approved intake (TUI)'],
  }),
  running: request({ view: viewAt('running', 'build'), attention: { kind: 'none' } }),
  'done with a merged PR': request({
    view: viewAt('done', 'cleanup'),
    attention: { kind: 'none' },
    artifacts: {
      pullRequest: { number: 6, url: PR_URL, state: 'merged' },
      links: [
        { label: 'pull request', url: PR_URL },
        { label: 'design canvas', url: 'https://claude.ai/artifact/canvas-with-a-long-identifier' },
      ],
    },
  }),
  'prompt focused': request({
    view: viewAt('failed', 'pr'),
    attention: { kind: 'stopped', status: 'failed', stage: 'pr', loops: 0, reason: 'pr failed', evidence: { kind: 'stderr', lines: ['fatal: no remote'] } },
    prompt: { draft: { text: 'push to the fork instead' }, focused: true },
    changeSize: { committed: { files: 12, insertions: 340, deletions: 80 }, uncommitted: { files: 3, insertions: 25, deletions: 4 } },
    internals: INTERNALS,
  }),
};

describe('detailPaneLines', () => {
  it('opens a structure block with the stage, the loop count and the findings', () => {
    const lines = texts(STATES['blocked by structure review'] as DetailPaneRequest);

    expect(lines[0]).toBe('Blocked at structure after 3 loops');
    expect(lines[1]).toBe('structure failed (failed 3 times)');
    expect(lines.slice(2, 8)).toEqual(['Findings in structure.md', ...FINDINGS.map((line) => `  ${line}`)]);
  });

  it('lists the conflicting files of a rebase conflict', () => {
    const lines = texts(request({ ...(STATES['blocked by rebase conflict'] as DetailPaneRequest) }));

    expect(lines).toContain('Conflicting files');
    expect(lines).toContain('  src/b.ts');
  });

  it('shows the last stderr lines of a failed command', () => {
    const lines = texts(
      request({
        view: viewAt('failed', 'pr'),
        attention: { kind: 'stopped', status: 'failed', stage: 'pr', loops: 0, reason: 'pr failed', evidence: { kind: 'stderr', lines: ['e1', 'e2'] } },
      }),
    );

    expect(lines.slice(0, 5)).toEqual(['Failed at pr', 'pr failed', 'Last stderr', '  e1', '  e2']);
  });

  it('shows the gate summary and each question with its option labels', () => {
    const lines = texts(STATES['awaiting a gate with questions'] as DetailPaneRequest);

    expect(lines.slice(0, 6)).toEqual([
      'Waiting at the plan gate',
      'Pick the session store and the export formats.',
      `1. ${STORE_QUESTION}`,
      '   Redis (Recommended) / Postgres',
      '2. Which export formats should we ship? (pick any)',
      '   CSV (Recommended) / JSON',
    ]);
    expect(lines).toContain('Decisions');
    expect(lines).toContain('+ Approved intake (TUI)');
  });

  it('shows a running task as its status line, with no needs-you section', () => {
    const lines = texts(STATES['running'] as DetailPaneRequest);

    expect(lines).toContain('build  medium  running  27m00s in stage');
    expect(lines.some((line) => /Blocked|Failed|Waiting/.test(line))).toBe(false);
  });

  it('links the PR of a done task', () => {
    const lines = detailPaneLines(STATES['done with a merged PR'] as DetailPaneRequest);
    const spans = lines.flatMap((line) => line.spans);

    expect(lines.map(lineText)).toContain('PR        #6 merged');
    expect(spans.find((piece) => piece.text === '#6')?.url).toBe(PR_URL);
  });

  it('shows committed and uncommitted changes apart, the uncommitted part in yellow', () => {
    const lines = detailPaneLines(STATES['prompt focused'] as DetailPaneRequest);
    const changes = lines.find((line) => lineText(line).startsWith('changes'));

    expect(lineText(changes ?? { spans: [] })).toBe('changes   12 files +340 -80 (* 3 files +25 -4 uncommitted)');
    expect(changes?.spans.find((piece) => piece.text.includes('uncommitted'))?.tone).toBe('yellow');
  });

  it.each([
    [{ committed: { files: 0, insertions: 0, deletions: 0 }, uncommitted: { files: 0, insertions: 0, deletions: 0 } }, 'changes   none'],
    [{ committed: { files: 0, insertions: 0, deletions: 0 }, uncommitted: { files: 1, insertions: 2, deletions: 0 } }, 'changes   nothing committed (* 1 file +2 -0 uncommitted)'],
    [{ committed: { files: 2, insertions: 5, deletions: 1 }, uncommitted: { files: 0, insertions: 0, deletions: 0 } }, 'changes   2 files +5 -1'],
    [undefined, 'changes   -'],
  ] as [ChangeSize | undefined, string][])('labels the change size %j', (changeSize, expected) => {
    expect(texts(request({ view: viewAt('running', 'build'), attention: { kind: 'none' }, changeSize }))).toContain(expected);
  });

  it('shows the prompt with its draft and cursor when focused, and a hint when not', () => {
    const focused = texts(STATES['prompt focused'] as DetailPaneRequest);
    const idle = texts(request({ view: viewAt('awaiting_gate', 'plan'), attention: { kind: 'gate', stage: 'plan', gate: GateFixture.validGate('plan') } }));
    const done = texts(STATES['done with a merged PR'] as DetailPaneRequest);

    expect(focused).toContain('> push to the fork instead ');
    expect(idle).toContain('> m: reply to the gate');
    expect(done.some((line) => line.startsWith('> '))).toBe(false);
  });

  it('shows branch, worktree, session and resume only with internals', () => {
    const hidden = texts(STATES['running'] as DetailPaneRequest);
    const shown = texts(request({ ...(STATES['running'] as DetailPaneRequest), internals: INTERNALS }));
    const labels = ['branch', 'worktree', 'session', 'resume', 'files'];

    expect(hidden.filter((line) => labels.some((label) => line.startsWith(label)))).toEqual([]);
    expect(labels.every((label) => shown.some((line) => line.startsWith(label)))).toBe(true);
    expect(shown).toContain('files     [brief.md]  plan.md');
  });

  it('marks a stale driver', () => {
    expect(texts(request({ view: viewAt('running', 'build'), attention: { kind: 'stale' } }))[0]).toBe('Stale: no driver is running this task');
  });

  it('names the gate problem when gate.json cannot be read', () => {
    const lines = texts(
      request({
        view: viewAt('awaiting_gate', 'plan'),
        attention: { kind: 'gate-unread', stage: 'plan', problem: 'gate.json is missing', note: 'Read plan.md, then approve.' },
      }),
    );

    expect(lines.slice(0, 3)).toEqual(['Waiting at the plan gate', 'Read plan.md, then approve.', 'gate.json is missing']);
  });

  it.each(Object.entries(STATES))('keeps every line of "%s" inside 40 columns', (_name, state) => {
    const narrow = detailPaneLines({ ...state, internals: INTERNALS, width: 40 }).map(lineText);

    expect(narrow.filter((line) => line.length > 40)).toEqual([]);
  });
});
