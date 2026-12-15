import type { Key } from 'ink';
import { describe, expect, it } from 'vitest';

import { footerText, KEY_BINDINGS, REORDER_TERMINAL_NOTE, resolveKeyAction, type KeyAction } from './key-bindings.js';

function keyOf(overrides: Partial<Key> = {}): Key {
  return {
    upArrow: false,
    downArrow: false,
    leftArrow: false,
    rightArrow: false,
    pageDown: false,
    pageUp: false,
    home: false,
    end: false,
    return: false,
    escape: false,
    ctrl: false,
    shift: false,
    tab: false,
    backspace: false,
    delete: false,
    meta: false,
    super: false,
    hyper: false,
    capsLock: false,
    numLock: false,
    ...overrides,
  };
}

describe('resolveKeyAction', () => {
  it('approves with a in both screens and toggles done tasks with A in the list', () => {
    expect(resolveKeyAction('a', keyOf(), 'list')).toBe('approve');
    expect(resolveKeyAction('a', keyOf(), 'view')).toBe('approve');
    expect(resolveKeyAction('A', keyOf({ shift: true }), 'list')).toBe('all');
    expect(resolveKeyAction('A', keyOf({ shift: true }), 'view')).toBeUndefined();
  });

  it('opens the task view with enter from the list only', () => {
    expect(resolveKeyAction('\r', keyOf({ return: true }), 'list')).toBe('open-view');
    expect(resolveKeyAction('\r', keyOf({ return: true }), 'view')).toBeUndefined();
    expect(resolveKeyAction('\r', keyOf({ return: true }), 'confirm')).toBeUndefined();
  });

  it('gives esc a meaning only in the view and the prompt', () => {
    expect(resolveKeyAction('', keyOf({ escape: true }), 'list')).toBeUndefined();
    expect(resolveKeyAction('', keyOf({ escape: true }), 'view')).toBe('back');
    expect(resolveKeyAction('', keyOf({ escape: true }), 'confirm')).toBe('confirm-no');
  });

  it('reads n as new task in the list and as cancel in the prompt', () => {
    expect(resolveKeyAction('n', keyOf(), 'list')).toBe('new');
    expect(resolveKeyAction('n', keyOf(), 'confirm')).toBe('confirm-no');
    expect(resolveKeyAction('y', keyOf(), 'confirm')).toBe('confirm-yes');
    expect(resolveKeyAction('q', keyOf(), 'confirm')).toBeUndefined();
  });

  it('moves the selection in the list and scrolls or switches tabs in the view', () => {
    expect(resolveKeyAction('j', keyOf(), 'list')).toBe('down');
    expect(resolveKeyAction('j', keyOf(), 'view')).toBe('scroll-down');
    expect(resolveKeyAction('', keyOf({ upArrow: true }), 'view')).toBe('scroll-up');
    expect(resolveKeyAction('h', keyOf(), 'view')).toBe('tab-prev');
    expect(resolveKeyAction('', keyOf({ rightArrow: true }), 'view')).toBe('tab-next');
    expect(resolveKeyAction('l', keyOf(), 'list')).toBeUndefined();
  });

  it('opens the graph with g from the list only, and scrolls or closes it inside', () => {
    expect(resolveKeyAction('g', keyOf(), 'list')).toBe('graph');
    expect(resolveKeyAction('g', keyOf(), 'view')).toBeUndefined();
    expect(resolveKeyAction('j', keyOf(), 'graph')).toBe('graph-scroll-down');
    expect(resolveKeyAction('', keyOf({ upArrow: true }), 'graph')).toBe('graph-scroll-up');
    expect(resolveKeyAction('', keyOf({ escape: true }), 'graph')).toBe('graph-close');
    expect(resolveKeyAction('q', keyOf(), 'graph')).toBeUndefined();
  });

  it('reorders with shift or option arrows and capital letters, and selects with plain arrows and k/j', () => {
    expect(resolveKeyAction('', keyOf({ upArrow: true }), 'list')).toBe('up');
    expect(resolveKeyAction('k', keyOf(), 'list')).toBe('up');
    expect(resolveKeyAction('j', keyOf(), 'list')).toBe('down');
    expect(resolveKeyAction('', keyOf({ upArrow: true, shift: true }), 'list')).toBe('queue-up');
    expect(resolveKeyAction('', keyOf({ upArrow: true, meta: true }), 'list')).toBe('queue-up');
    expect(resolveKeyAction('K', keyOf({ shift: true }), 'list')).toBe('queue-up');
    expect(resolveKeyAction('', keyOf({ downArrow: true, shift: true }), 'list')).toBe('queue-down');
    expect(resolveKeyAction('J', keyOf({ shift: true }), 'list')).toBe('queue-down');
    expect(resolveKeyAction('', keyOf({ home: true, shift: true }), 'list')).toBe('queue-top');
    expect(resolveKeyAction('T', keyOf({ shift: true }), 'list')).toBe('queue-top');
    expect(resolveKeyAction('', keyOf({ end: true, shift: true }), 'list')).toBe('queue-bottom');
    expect(resolveKeyAction('B', keyOf({ shift: true }), 'list')).toBe('queue-bottom');
    expect(resolveKeyAction('t', keyOf(), 'list')).toBe('talk');
    expect(resolveKeyAction('K', keyOf({ shift: true }), 'view')).toBeUndefined();
  });

  it('keeps every line of the terminal note under 70 characters', () => {
    expect(REORDER_TERMINAL_NOTE.split('\n').filter((line) => line.length >= 70)).toEqual([]);
  });

  it('binds every action in exactly one row', () => {
    const actions: KeyAction[] = KEY_BINDINGS.map((binding) => binding.action);

    expect(new Set(actions).size).toBe(actions.length);
  });

  it('keeps overlay descriptions under 70 characters', () => {
    expect(KEY_BINDINGS.filter((binding) => binding.description.length >= 70)).toEqual([]);
  });
});

describe('footerText', () => {
  it('lists the short footer of each scope', () => {
    expect(footerText('list')).toBe('up/down move  enter open  J/K reorder  a approve  t talk  g graph  ? help');
    expect(footerText('view')).toBe('up/down scroll  left/right tab  esc back  a approve  t talk  ? help');
    expect(footerText('confirm')).toBe('y approve  n/esc cancel');
  });
});
