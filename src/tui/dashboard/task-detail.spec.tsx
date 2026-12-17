import { render } from 'ink-testing-library';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';

import { taskView } from '../../testing/fake-factory-app.js';
import { EMPTY_EDITOR } from '../line-editor.js';
import { scrollWindow } from '../text/scroll-window.js';
import { ThemeContext, themeFor } from '../text/theme.js';
import { dashboardLayout } from './dashboard-layout.js';
import { detailPaneLines } from './detail-pane-lines.js';
import { TaskDetail } from './task-detail.js';

const LAYOUT = dashboardLayout({ columns: 88, rows: 60 });

function frameOf(branch: string): string {
  const view = taskView('T-001', { status: 'running' });
  const long = { ...view, task: { ...view.task, branch } };

  const { lines } = detailPaneLines({
    view: long,
    attention: { kind: 'none' },
    gatePanel: [],
    decisions: [],
    artifacts: { pullRequest: undefined, links: [] },
    prompt: { draft: EMPTY_EDITOR, focused: false, focusKey: 'm' },
    changeSize: undefined,
    now: new Date('2026-01-01T10:00:00.000Z'),
    internals: { resumeCommand: undefined, files: [], nextFile: undefined },
    queue: {},
    openKey: 'enter',
    briefLead: '',
    briefReply: undefined,
    width: LAYOUT.detailWidth,
    height: LAYOUT.detailRows,
  });

  const { lastFrame, unmount } = render(
    <ThemeContext.Provider value={themeFor('truecolor')}>
      <TaskDetail
        lines={lines}
        window={scrollWindow({ lineCount: lines.length, rows: LAYOUT.detailRows, scroll: 0 })}
        talk={null}
        focused={false}
        layout={LAYOUT}
        dividerActive={false}
      />
    </ThemeContext.Provider>
  );

  const frame = stripVTControlCharacters(lastFrame() ?? '');
  unmount();

  return frame;
}

describe('TaskDetail', () => {
  it('keeps a 90-character branch inside the card, starting on its label row', () => {
    const branch = `factory/${'b'.repeat(82)}`;

    const rows = frameOf(branch).split('\n');

    expect(rows.filter(row => row.length > LAYOUT.detail.width)).toEqual([]);
    expect(rows.some(row => row.startsWith('│ branch    factory/b'))).toBe(true);
  });
});
