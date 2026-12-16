import { describe, expect, it } from 'vitest';

import type { TaskFileLines } from '../../views/task-artifacts.js';

import { taskView, tuiTestConfig } from '../../testing/fake-factory-app.js';
import { taskViewLayout } from '../screen-layout.js';
import { lineText } from '../text/styled-text.js';
import { overviewCards } from './overview-cards.js';
import { artifactLines, buildTaskViewModel, type TaskViewSources } from './task-view-model.js';

const LAYOUT = taskViewLayout({
  rows: 40,
  columns: 100,
  fileNames: [],
  decisionCount: 1,
  artifactRows: 2,
  notice: false,
}).overview;

function cardsOf(sources: { files?: TaskFileLines[]; events?: TaskViewSources['events'] }) {
  const model = buildTaskViewModel({
    view: taskView('T-001', { status: 'running' }),
    config: tuiTestConfig(),
    files: sources.files ?? [],
    events: sources.events ?? [],
    runChats: [],
    runLogLinks: [],
    taskDir: '/t',
  });

  return overviewCards(model, LAYOUT, artifactLines(model.artifacts, LAYOUT.artifactsWidth));
}

describe('overviewCards', () => {
  it('renders the brief as markdown and marks decisions with a green +', () => {
    const cards = cardsOf({
      files: [{ name: 'brief.md', lines: ['# Tabs'] }],
      events: [{ type: 'approve', stage: 'plan', at: '2026-01-01T11:00:00.000Z' }],
    });

    expect(cards.brief.lines.map(lineText)).toEqual(['Tabs']);
    expect(cards.decisions.lines.map(lineText)).toEqual(['+ Approved plan (unknown)']);
    expect(cards.decisions.lines[0]?.spans[0]).toMatchObject({ text: '+', tone: 'green' });
    expect(cards.liveChat.lines.map(lineText).join('\n')).toContain('approved plan');
  });

  it('shows the empty texts', () => {
    const cards = cardsOf({});

    expect(cards.brief.lines.map(lineText)).toEqual(['No brief.md yet.']);
    expect(cards.decisions.lines.map(lineText)).toEqual(['None yet.']);
    expect(cards.liveChat.lines.map(lineText)).toEqual(['Nothing said yet.']);
  });
});
