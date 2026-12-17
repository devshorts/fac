import { describe, expect, it } from 'vitest';

import { activateView, paneState, withPaneState } from './task-view-panes.js';
import { FOLLOW, INITIAL_VIEW, type ViewState } from './task-view-state.js';

const IN_CHAT: ViewState = { ...INITIAL_VIEW, tab: 'chat', focus: 'input', scroll: 4, parked: { log: 9 } };

describe('paneState', () => {
  it('is the state itself for the view with the keys', () => {
    expect(paneState(IN_CHAT, 'chat')).toBe(IN_CHAT);
  });

  it('shows another view at its own scroll, without the focus', () => {
    expect(paneState(IN_CHAT, 'log')).toEqual({ ...IN_CHAT, tab: 'log', focus: 'tabs', scroll: 9 });
  });

  it('starts a view that was never scrolled at its top, and Chat at its end', () => {
    expect(paneState(IN_CHAT, 'brief').scroll).toBe(0);
    expect(paneState({ ...IN_CHAT, tab: 'log' }, 'chat').scroll).toBe(FOLLOW);
  });
});

describe('withPaneState', () => {
  it('is the step itself for the view with the keys', () => {
    const step = { ...IN_CHAT, scroll: 5 };

    expect(withPaneState(IN_CHAT, 'chat', step)).toBe(step);
  });

  it('keeps the keys, and parks the scroll a step gave another view', () => {
    const step = { ...paneState(IN_CHAT, 'context'), file: 2, scroll: 6 };

    expect(withPaneState(IN_CHAT, 'context', step)).toEqual({ ...IN_CHAT, file: 2, parked: { log: 9, context: 6 } });
  });
});

describe('activateView', () => {
  it('is the state itself for the view that has the keys', () => {
    expect(activateView(IN_CHAT, 'chat')).toBe(IN_CHAT);
  });

  it('keeps both scrolls on the way to another view and back', () => {
    const log = activateView(IN_CHAT, 'log');
    expect(log).toMatchObject({ tab: 'log', focus: 'panel', scroll: 9 });

    const scrolled = { ...log, scroll: 12 };
    const back = activateView(scrolled, 'chat');

    expect(back).toMatchObject({ tab: 'chat', focus: 'input', scroll: 4 });
    expect(activateView(back, 'log')).toMatchObject({ tab: 'log', scroll: 12 });
  });

  it('parks no scroll for the cards', () => {
    const cards = activateView(IN_CHAT, 'overview');

    expect(cards).toMatchObject({ tab: 'overview', focus: 'panel', parked: { log: 9, chat: 4 } });
    expect(activateView(cards, 'chat')).toMatchObject({ tab: 'chat', scroll: 4 });
  });
});
