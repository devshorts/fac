import { waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { SettableClockEnv } from '../../src/testing/settable-clock-env.js';
import { BLOCKED_NOTE } from '../../src/testing/web-fixture.js';
import { DashboardPage } from './testing/dashboard-page.js';

const SECTION_TITLES = ['Stage times', 'Brief', 'Artifacts', 'Decisions', 'Chat', 'Session'];

function board(): HTMLElement {
  return within(document.body).getByRole('main', { hidden: true });
}

function rootClass(): string | undefined {
  return board().parentElement?.className;
}

function texts(root: HTMLElement, selector: string): (string | null)[] {
  return [...root.querySelectorAll(selector)].map(element => element.textContent);
}

async function clickClose(panel: HTMLElement): Promise<void> {
  await userEvent.click(within(panel).getByRole('button', { name: 'Close' }));
}

describe('task detail panel', () => {
  it('docks the detail after the board', async () => {
    const page = await DashboardPage.open();

    const panel = await page.select('T-003');

    expect(board().compareDocumentPosition(panel)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect([...panel.classList]).toEqual(['panel', 'docked']);
    expect(rootClass()).toBe('app with-panel');
  });

  it('scrolls the selected row into view', async () => {
    const page = await DashboardPage.open();
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');

    onTestFinished(() => {
      scrollIntoView.mockRestore();
    });

    await page.select('T-003');

    const row = (await page.rowButton('T-003')).closest('tr');
    expect(scrollIntoView.mock.contexts).toEqual([row]);
    expect(scrollIntoView.mock.calls).toEqual([[{ block: 'nearest' }]]);
  });

  it('shows every section of the task', async () => {
    const page = await DashboardPage.open();

    const panel = await page.select('T-004');

    const row = (await page.rowButton('T-004')).closest('tr');
    expect(texts(panel, '.panel-heading .title')).toEqual(['Blocked task']);
    expect(texts(panel, '.pill')).toEqual([row?.querySelector('.pill')?.textContent]);
    expect(texts(panel, '.strip span')).toEqual(['synthesize', 'build']);
    expect(panel.textContent).toContain(BLOCKED_NOTE);
    expect(texts(panel, 'h3')).toEqual(SECTION_TITLES);
  });

  it('names the scopes of the task between the stages and the note', async () => {
    const page = await DashboardPage.open();
    const { h } = page.fixture;
    h.store.save({ ...h.task('T-004'), scopes: ['a', 'a/b'] });

    const panel = await page.select('T-004');

    const scopes = await within(panel).findByText('Scopes: a, a/b');
    expect(scopes.previousElementSibling?.className).toContain('strip');
    expect(scopes.nextElementSibling?.textContent).toBe(BLOCKED_NOTE);
  });

  it('has no scopes line for a task without scopes', async () => {
    const page = await DashboardPage.open();

    const panel = await page.select('T-004');

    expect(panel.textContent).not.toContain('Scopes');
  });

  it('says what a waiting task waits for', async () => {
    const page = await DashboardPage.open();
    const { h } = page.fixture;
    h.app.addDependency('T-002', 'T-003');
    h.store.save({ ...h.task('T-002'), status: 'awaiting_tasks' });

    const panel = await page.select('T-002');

    await waitFor(() => {
      expect(panel.textContent).toContain('waits for T-003');
    });
  });

  it("grows the running stage's time", async () => {
    const clock = new SettableClockEnv(new Date(0));
    const page = await DashboardPage.open({ env: clock });
    const startedAt = page.fixture.startBuild('T-002').getTime();

    clock.setNow(new Date(startedAt + 30_000));
    const panel = await page.select('T-002');
    const time = () => within(panel).getByRole('row', { current: 'step' }).querySelector('.stage-time')?.textContent;

    expect(time()).toBe('30s');
    expect(panel.textContent).toContain('1m30s working');

    clock.setNow(new Date(startedAt + 90_000));

    await waitFor(
      () => {
        expect(time()).toBe('1m30s');
      },
      { timeout: 3000 }
    );

    expect(panel.textContent).toContain('2m30s working');
  });

  it('shows the chat date when the day changes', async () => {
    const page = await DashboardPage.open();
    const { h } = page.fixture;
    h.store.appendInbox('T-004', { type: 'message', text: 'late', at: '2026-12-17T21:09:00.000Z' });
    h.store.appendInbox('T-004', { type: 'message', text: 'early', at: '2026-12-18T01:00:00.000Z' });

    const panel = await page.select('T-004');

    expect(texts(panel, '.chat-day')).toEqual(['2026-12-17', '2026-12-18']);
    expect(texts(panel, '.chat-entry .chat-clock')).toEqual(['21:09', '01:00']);
  });

  it('moves focus to the panel heading', async () => {
    const page = await DashboardPage.open();

    const panel = await page.select('T-003');

    expect(document.activeElement).toBe(panel.querySelector('.panel-heading'));
  });

  it('Close returns focus to the row', async () => {
    const page = await DashboardPage.open();

    await clickClose(await page.select('T-003'));

    expect(page.hasDetail()).toBe(false);
    expect(document.activeElement).toBe(await page.rowButton('T-003'));
  });

  it('Escape returns focus to the row', async () => {
    const page = await DashboardPage.open();

    await page.select('T-003');
    await userEvent.keyboard('{Escape}');

    expect(page.hasDetail()).toBe(false);
    expect(document.activeElement).toBe(await page.rowButton('T-003'));
  });

  it('drops the docked layout on close', async () => {
    const page = await DashboardPage.open();

    const panel = await page.select('T-003');
    const openClass = rootClass();
    await clickClose(panel);

    expect([openClass, rootClass()]).toEqual(['app with-panel', 'app']);
  });

  it('opens as a modal over an inert board below 1200px', async () => {
    const page = await DashboardPage.open({ wide: false });

    const panel = await page.select('T-003');

    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBe('true');
    expect(board().hasAttribute('inert')).toBe(true);
    expect(rootClass()).toBe('app');
  });

  it('frees the board before focus returns', async () => {
    const page = await DashboardPage.open({ wide: false });

    const panel = await page.select('T-003');
    const inertOnFocus: boolean[] = [];

    (await page.rowButton('T-003')).addEventListener('focus', () => {
      inertOnFocus.push(board().hasAttribute('inert'));
    });

    await clickClose(panel);

    expect(inertOnFocus).toEqual([false]);
  });
});
