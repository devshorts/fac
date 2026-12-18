import { within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { GateQuestions } from '../../src/tasks/gate-questions.js';

import { GateFixture } from '../../src/testing/gate-fixture.js';
import { type GateTaskFields } from '../../src/testing/web-fixture.js';
import { DashboardPage } from './testing/dashboard-page.js';

const CANVAS = 'https://claude.ai/artifact/x';

const NOTE = 'waits at synthesize; Boards not published: artifacts are off';

async function gateCard(gate: GateQuestions, gateTask: GateTaskFields = {}): Promise<HTMLElement> {
  const page = await DashboardPage.open({ gate, gateTask });

  return page.waitingCard('T-001');
}

function boardLinks(card: HTMLElement): { text: string | null; href: string | null }[] {
  return [...card.querySelectorAll('.boards a')].map(link => ({
    text: link.textContent,
    href: link.getAttribute('href'),
  }));
}

describe('the gate card', () => {
  it('links the boards and shows previews', async () => {
    const card = await gateCard(GateFixture.boardsGate());

    expect(boardLinks(card)).toEqual([
      { text: 'direction-dense', href: '/tasks/T-001/boards/direction-dense' },
      { text: 'direction-airy', href: '/tasks/T-001/boards/direction-airy' },
      { text: 'states', href: '/tasks/T-001/boards/states' },
    ]);

    expect(card.querySelector('pre')?.textContent).toBe('T-001 | T-002\nT-003 | T-004');
    const preview = within(card).getByRole('link', { name: 'https://example.com/airy' });

    expect(preview.getAttribute('href')).toBe('https://example.com/airy');
    expect(preview.getAttribute('target')).toBe('_blank');
    expect(preview.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('links only the canvas once published', async () => {
    const card = await gateCard(GateFixture.boardsGate('synthesize', CANVAS));

    expect(boardLinks(card)).toEqual([{ text: 'Design canvas', href: CANVAS }]);
  });

  it('shows no links for a gate without boards', async () => {
    const card = await gateCard(GateFixture.validGate());

    expect(card.querySelector('.boards')).toBeNull();
  });
});

describe("the gate card's note", () => {
  it.for<{ name: string; flags: GateTaskFields }>([
    { name: 'a failed beforeGate command', flags: { beforeGateFailed: true } },
    { name: 'a gate fac holds', flags: { gateHeldByFac: true } },
  ])('shows why for $name above the summary', async ({ flags }) => {
    const gate = GateFixture.validGate();

    const card = await gateCard(gate, { ...flags, note: NOTE });

    const note = within(card).getByText(NOTE);
    const summary = within(card).getByText(gate.summary);
    expect(note.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows no note without a fac flag', async () => {
    const card = await gateCard(GateFixture.validGate(), { note: NOTE });

    expect(within(card).queryByText(NOTE)).toBeNull();
  });
});
