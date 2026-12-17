import { describe, expect, it, onTestFinished } from 'vitest';

import type { TaskStatus } from '../tasks/task-state.js';
import type { AnsiFrame, CellStyle } from '../testing/ansi-frame.js';

import { changedFile, changedHunk, sampleChangeSet } from '../testing/changed-file-fixtures.js';
import { agentRun, taskView, tuiTestConfig } from '../testing/fake-factory-app.js';
import { KEYS, TuiHarness } from '../testing/tui-harness.js';
import { panelTop } from './screen-layout.js';

const PLAN_RUN = agentRun('r1', { stage: 'plan', persona: 'planner', startedAt: '2026-01-01T10:00:00.000Z' });
const BORDER_COLUMN = 5;
const BRIEF = '# Goal\n\nRun `pnpm check` and **read** [the docs](https://a.b/c).\n\n> quoted\n';

const CHANGES = sampleChangeSet([
  changedFile('src/app.ts', {
    commit: 'both',
    hunks: [changedHunk({ start: 4321, lines: [' context line', '-old', '+new'], commit: 'uncommitted' })],
  }),
  changedFile('src/added.ts', { status: 'added' }),
  changedFile('src/gone.ts', { status: 'deleted' }),
]);

/** Bold, faint, underline, inverse and their ends; black, red, green, yellow, magenta, cyan and bright blue text; fills, bright green among them. */
const THEME_SAFE_CODES: readonly string[] = [
  1, 2, 4, 7, 22, 24, 27, 30, 31, 32, 33, 35, 36, 39, 41, 42, 43, 46, 49, 94, 102,
].map(String);

const FILLS: readonly string[] = ['cyan', 'green', 'red', 'yellow'];
/** Fills of the stage time bars, which hold no text. */
const BLANK_FILLS: readonly string[] = [...FILLS, 'greenBright'];

interface Opening {
  readonly status?: TaskStatus;
  /** Leaves T-002 out, so T-001 is selected whatever its status. */
  readonly alone?: boolean;
}

/** The TUI under tui.palette: terminal, on T-001 and a paused T-002, with text on every tab; closed when the test ends. */
async function started({ status = 'running', alone = false }: Opening = {}): Promise<TuiHarness> {
  const view = taskView('T-001', { status, stage: 'design', runs: [PLAN_RUN] });
  const others = alone ? [] : [taskView('T-002', { status: 'paused' })];

  const h = TuiHarness.create([view, ...others], {
    config: tuiTestConfig({ palette: 'terminal' }),
  });

  onTestFinished(() => {
    h.dispose();
  });

  h.app.changeSet.mockResolvedValue(CHANGES);
  h.writeTaskFile('T-001', 'brief.md', BRIEF);
  h.writeTaskFile('T-001', 'review.md', 'PR https://github.com/acme/app/pull/7');
  h.writeTaskFile('T-001', 'decisions.md', '- Keep it small (planner)\n');
  h.writeRunLog('T-001', PLAN_RUN, [{ tool: 'Bash ls' }, { tool: 'Bash pwd' }, 'Done.']);
  await h.start();

  return h;
}

/** The cells that are filled but neither blank or black on a colored fill nor the default colors inverted. */
function unsafeFills(frame: AnsiFrame): CellStyle[] {
  const text = frame.rows.join('');

  return frame.cellStyles().filter(({ fg, bg, inverse }, index) => {
    if (inverse) {
      return fg !== undefined || bg !== undefined;
    }
    if (bg !== undefined && text[index] === ' ') {
      return !BLANK_FILLS.includes(bg);
    }

    return bg !== undefined && (fg !== 'black' || !FILLS.includes(bg));
  });
}

/** Style of the last status-row cell that shows `text`. */
function statusRowStyle(h: TuiHarness, text: string): CellStyle {
  const frame = h.styledFrame();
  const row = frame.rows.length - 2;

  return frame.styleAt(row, frame.rows[row]?.lastIndexOf(text) ?? 0);
}

const TO_CHAT = [KEYS.enter, 'l'];
const TO_BRIEF = [...TO_CHAT, 'l'];
const TO_CONTEXT = [...TO_BRIEF, 'l'];
const TO_FILES = [...TO_CONTEXT, 'l'];
const TO_LOG = [...TO_FILES, 'l'];

describe('tui.palette: terminal', () => {
  it.each<{ name: string; keys: string[]; shows: string; status?: TaskStatus }>([
    { name: 'the dashboard', keys: [], shows: 'Tasks' },
    { name: 'the dashboard with finished tasks', keys: ['A'], shows: 'Tasks (all)', status: 'done' },
    { name: 'the detail prompt', keys: ['m'], shows: 'esc leave prompt' },
    { name: 'the Overview tab bar', keys: [KEYS.enter], shows: 'Decisions' },
    { name: 'the Overview cards', keys: [KEYS.enter, KEYS.down, KEYS.tab], shows: 'shift+tab card' },
    { name: 'the Chat tab bar', keys: TO_CHAT, shows: 'ran 2 tools' },
    { name: 'the Chat input', keys: [...TO_CHAT, KEYS.down], shows: 'esc leave input' },
    { name: 'the Brief tab bar', keys: TO_BRIEF, shows: 'Run pnpm check' },
    { name: 'the Brief panel', keys: [...TO_BRIEF, KEYS.down], shows: 'up/down scroll' },
    { name: 'the Context tab bar', keys: TO_CONTEXT, shows: '> brief.md' },
    { name: 'the Context list', keys: [...TO_CONTEXT, KEYS.down], shows: 'pick file' },
    { name: 'the Context reader', keys: [...TO_CONTEXT, KEYS.down, KEYS.right], shows: 'esc back to context' },
    { name: 'the Files tab bar', keys: TO_FILES, shows: 'context line' },
    { name: 'the Files list', keys: [...TO_FILES, KEYS.down], shows: 'read diff' },
    { name: 'the Files diff', keys: [...TO_FILES, KEYS.down, KEYS.right], shows: 'esc back to files' },
    { name: 'the Files message input', keys: [...TO_FILES, KEYS.down, 'm'], shows: 'hunk 1 of 1' },
    { name: 'the Log tab bar', keys: TO_LOG, shows: 'Done.' },
    { name: 'the Log panel', keys: [...TO_LOG, KEYS.down], shows: 'up/down scroll' },
    { name: 'the reply prompt', keys: ['r'], shows: 'Reply to T-001:', status: 'awaiting_gate' },
    { name: 'the approve prompt', keys: ['a'], shows: 'Approve design for T-001?', status: 'awaiting_gate' },
    { name: 'the stage picker', keys: ['b'], shows: 'Resume T-001 from:', status: 'blocked' },
    { name: 'the new-task title step', keys: ['n'], shows: 'New task title:' },
    { name: 'the new-task title error', keys: ['n', KEYS.enter], shows: 'New task title:' },
    { name: 'the new-task brief step', keys: ['n', 'x', KEYS.enter], shows: 'Brief:' },
    { name: 'the help', keys: ['?'], shows: 'In the task list' },
    { name: 'the workflow graph', keys: ['g'], shows: ' workflow ' },
    { name: 'the files graph', keys: ['g', KEYS.tab], shows: ' files ' },
  ])('uses only theme-safe codes on $name', async ({ keys, shows, status }) => {
    const h = await started({ status });

    await h.press(...keys);

    expect(h.frame()).toContain(shows);
    const frame = h.styledFrame();
    expect([...frame.sgrCodes].filter(code => !THEME_SAFE_CODES.includes(code))).toEqual([]);
    expect(unsafeFills(frame)).toEqual([]);
  });

  it('draws normal, bright and dim text in the default foreground', async () => {
    const h = await started();

    const frame = h.styledFrame();

    expect(frame.styleOf('T-002')).toMatchObject({ fg: undefined, dim: false, bold: true });
    expect(frame.styleOf('Task T-002')).toMatchObject({ fg: undefined, dim: false, bold: false });

    expect(frame.styleAt(frame.rows.length - 1, h.footerRow().indexOf(' message') + 1)).toMatchObject({
      fg: undefined,
      dim: true,
    });
  });

  it.each<{ status: TaskStatus; pill: string; fill: string }>([
    { status: 'running', pill: ' running ', fill: 'cyan' },
    { status: 'awaiting_gate', pill: ' waiting on you ', fill: 'yellow' },
    { status: 'blocked', pill: ' blocked ', fill: 'red' },
    { status: 'failed', pill: ' failed ', fill: 'red' },
    { status: 'done', pill: ' done ', fill: 'green' },
  ])('fills the $status pill $fill with black text', async ({ status, pill, fill }) => {
    const h = await started({ status, alone: true });

    await h.press('A', KEYS.enter);

    expect(h.styledFrame().styleOf(pill)).toMatchObject({ fg: 'black', bg: fill, inverse: false, dim: false });
  });

  it.each<{ status: TaskStatus }>([{ status: 'ready' }, { status: 'paused' }, { status: 'cancelled' }])(
    'inverts the default colors in the $status pill',
    async ({ status }) => {
      const h = await started({ status, alone: true });

      await h.press('A', KEYS.enter);

      expect(h.styledFrame().styleOf(` ${status} `)).toMatchObject({
        fg: undefined,
        bg: undefined,
        inverse: true,
        dim: false,
      });
    }
  );

  it.each([
    { name: 'the selected task row', keys: [], text: 'T-001' },
    { name: 'the active tab', keys: [KEYS.enter], text: ' Overview ' },
    {
      name: 'the selected artifact link',
      keys: [KEYS.enter, KEYS.down, KEYS.tab, KEYS.tab, KEYS.tab, KEYS.tab],
      text: '#7',
    },
    { name: 'the focused file row', keys: [...TO_FILES, KEYS.down], text: '> * M   app.ts' },
    { name: 'the focused context row', keys: [...TO_CONTEXT, KEYS.down], text: '> brief.md' },
  ])('fills $name cyan with black text', async ({ keys, text }) => {
    const h = await started();

    await h.press(...keys);

    expect(h.styledFrame().styleOf(text)).toMatchObject({ fg: 'black', bg: 'cyan', dim: false });
  });

  it('fills the picked stage cyan with black text', async () => {
    const h = await started({ status: 'blocked' });

    await h.press('b');

    expect(statusRowStyle(h, 'design')).toMatchObject({ fg: 'black', bg: 'cyan' });
    expect(statusRowStyle(h, 'plan')).toMatchObject({ fg: 'cyan', bg: undefined });
  });

  it('inverts the default colors in the line-input cursor', async () => {
    const h = await started();
    await h.press('n');

    await h.type('abc|');

    const cursor = h.statusRow().indexOf('abc|') + 'abc|'.length;
    const frame = h.styledFrame();

    expect(frame.styleAt(frame.rows.length - 2, cursor)).toMatchObject({ fg: undefined, bg: undefined, inverse: true });
  });

  it('names the selected task and the filled tab through the harness', async () => {
    const h = await started();
    expect(h.selectedTaskId()).toBe('T-001');

    await h.press(KEYS.enter);

    expect(h.activeTab()).toBe('Overview');
    expect(h.tabCue()).toBe('tabs');
  });

  it('marks the focused card', async () => {
    const h = await started();
    await h.press(...TO_BRIEF);
    expect(h.styledFrame().styleAt(panelTop(2), 0)).toMatchObject({ fg: undefined, dim: true });

    await h.press(KEYS.down);

    expect(h.styledFrame().styleAt(panelTop(2), 0)).toMatchObject({ fg: 'cyan', dim: false });
  });

  it.each([
    { name: 'beside an unfocused prompt', keys: [], detail: { fg: undefined, dim: true } },
    { name: 'beside a focused prompt', keys: ['m'], detail: { fg: 'cyan', dim: false } },
  ])('marks both borders of a grabbed divider $name', async ({ keys, detail }) => {
    const h = await started();
    await h.press(...keys);
    const y = h.styledFrame().rows.findIndex(row => row.startsWith('╰'));
    const border = (offset: number) => h.styledFrame().styleAt(y + offset, BORDER_COLUMN);
    expect(border(0)).toMatchObject({ fg: undefined, dim: true });
    expect(border(1)).toMatchObject(detail);

    await h.mouseDown({ x: BORDER_COLUMN, y });
    expect(border(0)).toMatchObject({ fg: undefined, dim: false });
    expect(border(1)).toMatchObject({ fg: undefined, dim: false });

    await h.release({ x: BORDER_COLUMN, y });
    expect(border(0)).toMatchObject({ fg: undefined, dim: true });
    expect(border(1)).toMatchObject(detail);
  });

  it('sets hunk headers apart from context lines and dim text', async () => {
    const h = await started();

    await h.press(...TO_FILES);

    const frame = h.styledFrame();
    expect(frame.styleOf('@@ -4321')).toMatchObject({ fg: 'cyan', dim: false });
    expect(frame.styleOf('context line')).toMatchObject({ fg: undefined, dim: false });
    expect(frame.styleOf('4321  4321')).toMatchObject({ fg: undefined, dim: true });
  });
});
