import { render } from 'ink-testing-library';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';

import type { TaskView } from '../../engine/engine-contracts.js';
import type { TerminalSize } from '../screen-layout.js';

import { taskView, type TaskViewOptions } from '../../testing/fake-factory-app.js';
import { dashboardRows } from '../../views/task-order.js';
import { DEFAULT_KEY_BINDINGS } from '../key-binding-set.js';
import { KeyBindingsProvider } from '../key-bindings-context.js';
import { ThemeContext, themeFor } from '../text/theme.js';
import { dashboardLayout } from './dashboard-layout.js';
import { flatListContent } from './task-list-content.js';
import { TaskList } from './task-list.js';

const TITLE = 'Export sessions as a nightly archive';

function row(id: string, options: TaskViewOptions): TaskView {
  const view = taskView(id, { size: { value: 'medium', source: 'given' }, ...options });

  return { ...view, task: { ...view.task, title: TITLE } };
}

/** Rows as the list draws them, without the card's border; `waitingFor` gives every waiting task the same text. */
function listRows(views: readonly TaskView[], size: TerminalSize): { rows: string[]; width: number } {
  const layout = dashboardLayout(size);

  const { lastFrame, unmount } = render(
    <KeyBindingsProvider keyBindings={DEFAULT_KEY_BINDINGS}>
      <ThemeContext.Provider value={themeFor('truecolor')}>
        <TaskList
          content={flatListContent(dashboardRows(views, false))}
          selectedId={views[0]?.task.id}
          showAll={false}
          sort="default"
          search=""
          waitingFor={view => (view.needsYou ? 'approve plan' : undefined)}
          layout={layout}
          dividerActive={false}
        />
      </ThemeContext.Provider>
    </KeyBindingsProvider>
  );

  const rows = stripVTControlCharacters(lastFrame() ?? '')
    .split('\n')
    .filter(line => line.includes('T-0'))
    .map(line => line.slice(2, -2));

  unmount();

  return { rows, width: layout.listWidth };
}

const COUNTED = [
  row('T-001', { status: 'awaiting_gate', stage: 'implement', gateQuestionCount: 2 }),
  row('T-002', { status: 'awaiting_gate', stage: 'implement', gateQuestionCount: 1 }),
];

describe('TaskList', () => {
  it.each([
    { columns: 80, rows: 24, sizeShown: true },
    { columns: 54, rows: 40, sizeShown: false },
    { columns: 72, rows: 40, sizeShown: true },
  ])('shows the number of questions at $columns x $rows', ({ sizeShown, ...size }) => {
    const { rows, width } = listRows(COUNTED, size);

    expect(rows[0]).toContain('  2 questions  ');
    expect(rows[1]).toContain('  1 question   ');
    expect(rows.map(line => line.length)).toEqual([width, width]);
    expect(rows.map(line => line.includes('medium'))).toEqual([sizeShown, sizeShown]);
  });

  it.each([120, 200])('shows the full title and every other column at %i columns', columns => {
    const { rows } = listRows(COUNTED, { columns, rows: 40 });

    for (const [index, id] of ['T-001', 'T-002'].entries()) {
      expect(rows[index]).toContain(id);
      expect(rows[index]).toMatch(new RegExp(`medium +awaiting_gate +implement +\\d questions? +${TITLE}`));
    }
  });

  it('gives the title 11 columns at 54 columns while a count shows', () => {
    const { rows } = listRows(COUNTED, { columns: 54, rows: 40 });

    expect(rows[0]?.slice(-11)).toBe(`${TITLE.slice(0, 8)}...`);
  });

  it.each([{ gateQuestionCount: 0 }, {}])('keeps the waiting text and the size with %j', count => {
    const view = row('T-001', { status: 'awaiting_gate', stage: 'plan', ...count });

    const { rows } = listRows([view], { columns: 54, rows: 40 });

    expect(rows[0]).toContain('medium');
    expect(rows[0]).toContain('  app...  ');
    expect(rows[0]).not.toContain('question');
  });

  it('shows the size again once no row has a count', () => {
    const [waiting] = COUNTED;
    const running = row('T-002', { status: 'running', stage: 'implement' });
    const size = { columns: 54, rows: 40 };

    const counted = listRows([...(waiting === undefined ? [] : [waiting]), running], size);
    const uncounted = listRows([running], size);

    expect(counted.rows.some(line => line.includes('medium'))).toBe(false);
    expect(uncounted.rows[0]).toContain('medium');
  });
});
