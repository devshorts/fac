import { describe, expect, it } from 'vitest';

import type { HelpSectionId, KeyBinding } from './key-binding.js';
import type { KeyAction, TextKeyScope } from './key-bindings.js';
import type { KeyScope } from './key-scopes.js';

import { inkKey } from '../testing/ink-key.js';
import { DEFAULT_KEY_BINDINGS } from './key-binding-set.js';
import {
  HELP_SECTIONS,
  KEY_BINDINGS,
  KEY_FEATURES,
  REORDER_TERMINAL_NOTE,
  TEXT_SCOPE_TARGETS,
} from './key-bindings.js';
import { GENERAL_KEY_SCOPES, KEY_SCOPES } from './key-scopes.js';
import { OVERVIEW_CARD_SPECS } from './task-view/overview-card-specs.js';

/** What the default layout keys do in `scope`. */
function layoutActions(scope: KeyScope): (KeyAction | undefined)[] {
  const shift = inkKey({ shift: true });

  return [
    DEFAULT_KEY_BINDINGS.resolve('E', shift, scope),
    DEFAULT_KEY_BINDINGS.resolve('U', shift, scope),
    DEFAULT_KEY_BINDINGS.resolve('0', inkKey(), scope),
  ];
}

describe('keyText', () => {
  it("returns the overlay key of the action's row", () => {
    expect(DEFAULT_KEY_BINDINGS.keyText('pause', 'tabs')).toBe('p');
    expect(DEFAULT_KEY_BINDINGS.keyText('show-log', 'tabs')).toBe('L');
    expect(DEFAULT_KEY_BINDINGS.keyText('approve', 'dashboard')).toBe('a');
  });
});

describe('DEFAULT_KEY_BINDINGS.resolve', () => {
  it('approves with a in the list and the task view and toggles done tasks with A in the list only', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('a', inkKey(), 'dashboard')).toBe('approve');
    expect(DEFAULT_KEY_BINDINGS.resolve('a', inkKey(), 'tabs')).toBe('approve');
    expect(DEFAULT_KEY_BINDINGS.resolve('a', inkKey(), 'reader')).toBe('approve');
    expect(DEFAULT_KEY_BINDINGS.resolve('A', inkKey({ shift: true }), 'dashboard')).toBe('all');
    expect(DEFAULT_KEY_BINDINGS.resolve('A', inkKey({ shift: true }), 'tabs')).toBeUndefined();
  });

  it('opens the task view with enter from the list, and enter focuses the tab from the tab bar', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'dashboard')).toBe('open-view');
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'tabs')).toBe('nav-down');
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'context')).toBe('nav-right');
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'input')).toBe('send-message');
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'confirm')).toBeUndefined();
  });

  it('gives esc a meaning at every task view level and in the prompt, and clears the search in the list', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'dashboard')).toBe('clear-search');

    const scopes: KeyScope[] = [
      'tabs',
      'overview',
      'text',
      'context',
      'reader',
      'files',
      'diff',
      'input',
      'files-input',
      'gate-tab',
      'gate-tab-prompt',
    ];

    expect(scopes.map(scope => DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), scope))).toEqual(
      scopes.map(() => 'nav-back')
    );

    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'confirm')).toBe('confirm-no');
  });

  it('reads n as new task in the list and as cancel in the prompt', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('n', inkKey(), 'dashboard')).toBe('new');
    expect(DEFAULT_KEY_BINDINGS.resolve('n', inkKey(), 'confirm')).toBe('confirm-no');
    expect(DEFAULT_KEY_BINDINGS.resolve('y', inkKey(), 'confirm')).toBe('confirm-yes');
    expect(DEFAULT_KEY_BINDINGS.resolve('q', inkKey(), 'confirm')).toBeUndefined();
  });

  it('moves the selection in the list and navigates by focus level in the view', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('j', inkKey(), 'dashboard')).toBe('down');
    expect(DEFAULT_KEY_BINDINGS.resolve('j', inkKey(), 'text')).toBe('nav-down');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true }), 'overview')).toBe('nav-up');
    expect(DEFAULT_KEY_BINDINGS.resolve('h', inkKey(), 'tabs')).toBe('nav-left');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ rightArrow: true }), 'tabs')).toBe('nav-right');
    expect(DEFAULT_KEY_BINDINGS.resolve('l', inkKey(), 'context')).toBe('nav-right');
    expect(DEFAULT_KEY_BINDINGS.resolve('l', inkKey(), 'text')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('l', inkKey(), 'dashboard')).toBe('focus-gate');
  });

  it('moves into the gate questions with right, l or tab and back with esc, left or h', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ rightArrow: true }), 'dashboard')).toBe('focus-gate');
    expect(DEFAULT_KEY_BINDINGS.resolve('\t', inkKey({ tab: true }), 'dashboard')).toBe('focus-gate');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true }), 'gate')).toBe('gate-up');
    expect(DEFAULT_KEY_BINDINGS.resolve('k', inkKey(), 'gate')).toBe('gate-up');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ downArrow: true }), 'gate')).toBe('gate-down');
    expect(DEFAULT_KEY_BINDINGS.resolve('j', inkKey(), 'gate')).toBe('gate-down');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'gate')).toBe('gate-leave');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ leftArrow: true }), 'gate')).toBe('gate-leave');
    expect(DEFAULT_KEY_BINDINGS.resolve('h', inkKey(), 'gate')).toBe('gate-leave');
  });

  it('moves, picks and submits in the gate tab as on the dashboard', () => {
    const keys = [
      ['', inkKey({ upArrow: true })],
      ['j', inkKey()],
      ['\r', inkKey({ return: true })],
      [' ', inkKey()],
      ['a', inkKey()],
    ] as const;

    const actionsIn = (scope: KeyScope) => keys.map(([input, key]) => DEFAULT_KEY_BINDINGS.resolve(input, key, scope));

    expect(actionsIn('gate-tab')).toEqual(['gate-up', 'gate-down', 'gate-pick', 'gate-pick', 'gate-submit']);
    expect(actionsIn('gate-tab')).toEqual(actionsIn('gate'));
    expect(DEFAULT_KEY_BINDINGS.resolve('m', inkKey(), 'gate-tab')).toBe('focus-prompt');
    expect(DEFAULT_KEY_BINDINGS.resolve('h', inkKey(), 'gate-tab')).toBe('nav-back');
  });

  it.each(['m', 'r', 'R'])('gives %j no meaning in the gate questions', input => {
    const key = inkKey({ shift: input === 'R' });

    expect(DEFAULT_KEY_BINDINGS.resolve(input, key, 'gate')).toBeUndefined();
  });

  it('picks with enter or space, sends with a, and confirms with y or n', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'gate')).toBe('gate-pick');
    expect(DEFAULT_KEY_BINDINGS.resolve(' ', inkKey(), 'gate')).toBe('gate-pick');
    expect(DEFAULT_KEY_BINDINGS.resolve('a', inkKey(), 'gate')).toBe('gate-submit');
    expect(DEFAULT_KEY_BINDINGS.resolve('y', inkKey(), 'gate-confirm')).toBe('confirm-yes');
    expect(DEFAULT_KEY_BINDINGS.resolve('n', inkKey(), 'gate-confirm')).toBe('confirm-no');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'gate-confirm')).toBe('confirm-no');
  });

  it('leaves every key but enter and esc to the own answer', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'gate-input')).toBe('gate-text-done');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'gate-input')).toBe('gate-text-done');

    expect(['a', 'q', 'j', '?', ' '].map(text => DEFAULT_KEY_BINDINGS.resolve(text, inkKey(), 'gate-input'))).toEqual(
      Array.from({ length: 5 }, () => undefined)
    );
  });

  it('moves the dashboard divider with < and > and resets it with = in the list only', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('<', inkKey(), 'dashboard')).toBe('split-narrow');
    expect(DEFAULT_KEY_BINDINGS.resolve('>', inkKey(), 'dashboard')).toBe('split-widen');
    expect(DEFAULT_KEY_BINDINGS.resolve('=', inkKey(), 'dashboard')).toBe('split-reset');
    expect(DEFAULT_KEY_BINDINGS.resolve('>', inkKey(), 'tabs')).toBeUndefined();
  });

  it('switches the task list to a graph with v from the list only', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('v', inkKey(), 'dashboard')).toBe('toggle-task-graph');
    expect(DEFAULT_KEY_BINDINGS.resolve('v', inkKey(), 'tabs')).toBeUndefined();

    expect(DEFAULT_KEY_BINDINGS.helpRows('views')).toContainEqual({
      key: 'v',
      description: 'Show the tasks as a dependency graph, or as a flat list again',
    });
  });

  it('cycles the task list sort with O from the list only', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('O', inkKey({ shift: true }), 'dashboard')).toBe('cycle-sort');
    expect(DEFAULT_KEY_BINDINGS.resolve('O', inkKey({ shift: true }), 'tabs')).toBeUndefined();

    expect(DEFAULT_KEY_BINDINGS.helpRows('views')).toContainEqual({
      key: 'O',
      description: 'Sort the list: default, id, status, title',
    });
  });

  it('folds the graph with space and z from the list only', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve(' ', inkKey(), 'dashboard')).toBe('toggle-fold');
    expect(DEFAULT_KEY_BINDINGS.resolve('z', inkKey(), 'dashboard')).toBe('toggle-all-folds');
    expect(DEFAULT_KEY_BINDINGS.resolve(' ', inkKey(), 'tabs')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve(' ', inkKey(), 'prompt')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('z', inkKey(), 'tabs')).toBeUndefined();

    expect(DEFAULT_KEY_BINDINGS.helpRows('list')).toEqual(
      expect.arrayContaining([
        { key: 'space', description: 'Collapse or expand the tasks under the selected one' },
        { key: 'z', description: 'Collapse or expand every task in the graph' },
      ])
    );
  });

  it('opens the graph with g from the list only, and scrolls or closes it inside', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('g', inkKey(), 'dashboard')).toBe('graph');
    expect(DEFAULT_KEY_BINDINGS.resolve('g', inkKey(), 'tabs')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('j', inkKey(), 'graph')).toBe('graph-scroll-down');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true }), 'graph')).toBe('graph-scroll-up');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'graph')).toBe('graph-close');
    expect(DEFAULT_KEY_BINDINGS.resolve('q', inkKey(), 'graph')).toBeUndefined();
  });

  it('opens the decisions with D from the list only, and scrolls, filters or closes them inside', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('D', inkKey({ shift: true }), 'dashboard')).toBe('decisions');
    expect(DEFAULT_KEY_BINDINGS.resolve('D', inkKey({ shift: true }), 'tabs')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true }), 'decisions')).toBe('decisions-up');
    expect(DEFAULT_KEY_BINDINGS.resolve('k', inkKey(), 'decisions')).toBe('decisions-up');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ downArrow: true }), 'decisions')).toBe('decisions-down');
    expect(DEFAULT_KEY_BINDINGS.resolve('j', inkKey(), 'decisions')).toBe('decisions-down');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ leftArrow: true }), 'decisions')).toBe('decisions-prev');
    expect(DEFAULT_KEY_BINDINGS.resolve('h', inkKey(), 'decisions')).toBe('decisions-prev');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ rightArrow: true }), 'decisions')).toBe('decisions-next');
    expect(DEFAULT_KEY_BINDINGS.resolve('l', inkKey(), 'decisions')).toBe('decisions-next');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'decisions')).toBe('decisions-close');
    expect(DEFAULT_KEY_BINDINGS.resolve('q', inkKey(), 'decisions')).toBeUndefined();
  });

  it('reorders with shift or option arrows and capital letters, and selects with plain arrows and k/j', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true }), 'dashboard')).toBe('up');
    expect(DEFAULT_KEY_BINDINGS.resolve('k', inkKey(), 'dashboard')).toBe('up');
    expect(DEFAULT_KEY_BINDINGS.resolve('j', inkKey(), 'dashboard')).toBe('down');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true, shift: true }), 'dashboard')).toBe('queue-up');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true, meta: true }), 'dashboard')).toBe('queue-up');
    expect(DEFAULT_KEY_BINDINGS.resolve('K', inkKey({ shift: true }), 'dashboard')).toBe('queue-up');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ downArrow: true, shift: true }), 'dashboard')).toBe('queue-down');
    expect(DEFAULT_KEY_BINDINGS.resolve('J', inkKey({ shift: true }), 'dashboard')).toBe('queue-down');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ home: true, shift: true }), 'dashboard')).toBe('queue-top');
    expect(DEFAULT_KEY_BINDINGS.resolve('T', inkKey({ shift: true }), 'dashboard')).toBe('queue-top');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ end: true, shift: true }), 'dashboard')).toBe('queue-bottom');
    expect(DEFAULT_KEY_BINDINGS.resolve('B', inkKey({ shift: true }), 'dashboard')).toBe('queue-bottom');
    expect(DEFAULT_KEY_BINDINGS.resolve('t', inkKey(), 'dashboard')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('t', inkKey(), 'tabs')).toBe('talk');
    expect(DEFAULT_KEY_BINDINGS.resolve('K', inkKey({ shift: true }), 'tabs')).toBeUndefined();
  });

  it('opens the stage picker with b wherever task keys work and drives it with its own keys', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('b', inkKey(), 'dashboard')).toBe('resume-from');
    expect(DEFAULT_KEY_BINDINGS.resolve('b', inkKey(), 'tabs')).toBe('resume-from');
    expect(DEFAULT_KEY_BINDINGS.resolve('b', inkKey(), 'input')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ leftArrow: true }), 'stage-pick')).toBe('stage-prev');
    expect(DEFAULT_KEY_BINDINGS.resolve('h', inkKey(), 'stage-pick')).toBe('stage-prev');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ rightArrow: true }), 'stage-pick')).toBe('stage-next');
    expect(DEFAULT_KEY_BINDINGS.resolve('l', inkKey(), 'stage-pick')).toBe('stage-next');
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'stage-pick')).toBe('stage-resume');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'stage-pick')).toBe('stage-cancel');
    expect(DEFAULT_KEY_BINDINGS.resolve('q', inkKey(), 'stage-pick')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('b', inkKey(), 'stage-pick')).toBeUndefined();
  });

  it('switches graph tabs with left/right or h/l inside the graph only', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ leftArrow: true }), 'graph')).toBe('graph-tab');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ rightArrow: true }), 'graph')).toBe('graph-tab');
    expect(DEFAULT_KEY_BINDINGS.resolve('h', inkKey(), 'graph')).toBe('graph-tab');
    expect(DEFAULT_KEY_BINDINGS.resolve('l', inkKey(), 'graph')).toBe('graph-tab');
    expect(DEFAULT_KEY_BINDINGS.resolve('l', inkKey(), 'dashboard')).toBe('focus-gate');
  });

  it('cancels with x and cleans with W in the list and the task view, not in the inputs', () => {
    (['dashboard', 'tabs', 'overview', 'text', 'context', 'reader', 'files', 'diff'] as const).forEach(scope => {
      expect(DEFAULT_KEY_BINDINGS.resolve('x', inkKey(), scope)).toBe('cancel-task');
      expect(DEFAULT_KEY_BINDINGS.resolve('W', inkKey({ shift: true }), scope)).toBe('clean');
    });

    expect(DEFAULT_KEY_BINDINGS.resolve('x', inkKey(), 'input')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('x', inkKey(), 'prompt')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('x', inkKey(), 'files-input')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.keyText('cancel-task', 'dashboard')).toBe('x');
    expect(DEFAULT_KEY_BINDINGS.keyText('clean', 'dashboard')).toBe('W');
  });

  it('keeps every line of the terminal note under 70 characters', () => {
    expect(REORDER_TERMINAL_NOTE.split('\n').filter(line => line.length >= 70)).toEqual([]);
  });

  it('opens the Log with L in the task view but not in the list or the input', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('L', inkKey({ shift: true }), 'tabs')).toBe('show-log');
    expect(DEFAULT_KEY_BINDINGS.resolve('L', inkKey({ shift: true }), 'reader')).toBe('show-log');
    expect(DEFAULT_KEY_BINDINGS.resolve('L', inkKey({ shift: true }), 'dashboard')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('L', inkKey({ shift: true }), 'input')).toBeUndefined();
  });

  it('resolves letters to nothing in the input scope, so they stay text', () => {
    ['k', 'j', 'a', 'q', 't', '?', 'M', 'L'].forEach(letter => {
      expect(DEFAULT_KEY_BINDINGS.resolve(letter, inkKey(), 'input')).toBeUndefined();
    });

    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ tab: true }), 'input')).toBe('toggle-tools');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true }), 'input')).toBe('nav-up');
  });

  it('moves between the Overview cards with tab and shift+tab, and leaves the Chat input with shift+tab', () => {
    const tab = inkKey({ tab: true });
    const shiftTab = inkKey({ tab: true, shift: true });

    expect(DEFAULT_KEY_BINDINGS.resolve('', tab, 'overview')).toBe('next-card');
    expect(DEFAULT_KEY_BINDINGS.resolve('', shiftTab, 'overview')).toBe('prev-card');
    expect(DEFAULT_KEY_BINDINGS.resolve('', tab, 'tabs')).toBe('toggle-tools');
    expect(DEFAULT_KEY_BINDINGS.resolve('', shiftTab, 'input')).toBe('prev-pane');
  });

  it.each(['text', 'context', 'reader', 'files', 'diff'] as const)('moves between panes in %s', scope => {
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ tab: true }), scope)).toBe('next-pane');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ tab: true, shift: true }), scope)).toBe('prev-pane');
  });

  it('scrolls the help with up/down and closes it on any other key', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('j', inkKey(), 'help')).toBe('nav-down');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true }), 'help')).toBe('nav-up');
    expect(DEFAULT_KEY_BINDINGS.resolve('x', inkKey(), 'help')).toBe('help-close');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'help')).toBe('help-close');
  });

  it('focuses the prompt with m, toggles internals with i and refreshes changes with u in the list only', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('m', inkKey(), 'dashboard')).toBe('focus-prompt');
    expect(DEFAULT_KEY_BINDINGS.resolve('i', inkKey(), 'dashboard')).toBe('toggle-internals');
    expect(DEFAULT_KEY_BINDINGS.resolve('u', inkKey(), 'dashboard')).toBe('refresh-changes');
    expect(DEFAULT_KEY_BINDINGS.resolve('m', inkKey(), 'tabs')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('i', inkKey(), 'tabs')).toBeUndefined();
  });

  it('sends with enter, leaves with esc and moves with arrows in the prompt, where letters stay text', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'prompt')).toBe('send-prompt');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'prompt')).toBe('leave-prompt');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true }), 'prompt')).toBe('up');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ downArrow: true }), 'prompt')).toBe('down');
    expect(DEFAULT_KEY_BINDINGS.resolve('p', inkKey({ ctrl: true }), 'prompt')).toBe('pause');

    ['m', 'i', 'u', 'k', 'j', 'a', 'p', 'q', 't', '?'].forEach(letter => {
      expect(DEFAULT_KEY_BINDINGS.resolve(letter, inkKey(), 'prompt')).toBeUndefined();
    });
  });

  it('takes only esc, enter and the arrows once the task of the prompt left the list', () => {
    const released = [
      { escape: true },
      { return: true },
      { upArrow: true },
      { downArrow: true },
      { leftArrow: true },
      { rightArrow: true },
    ].map(key => DEFAULT_KEY_BINDINGS.resolve('', inkKey(key), 'prompt-lost'));

    const dropped = ['s', 'p', 'q', ' '].map(text => DEFAULT_KEY_BINDINGS.resolve(text, inkKey(), 'prompt-lost'));

    expect(released).toEqual(Array.from({ length: 6 }, () => 'leave-prompt'));
    expect(dropped).toEqual(Array.from({ length: 4 }, () => undefined));
  });

  it('creates with enter and cancels with esc in the new-task form', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'new-task-text')).toBe('form-submit-text');
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ escape: true }), 'new-task-text')).toBe('form-cancel');
    expect(DEFAULT_KEY_BINDINGS.resolve('h', inkKey(), 'new-task-text')).toBeUndefined();
  });

  it('turns brainstorm first on and off with ctrl+b in the new-task form', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('b', inkKey({ ctrl: true }), 'new-task-text')).toBe('form-toggle-brainstorm');
    expect(DEFAULT_KEY_BINDINGS.resolve('b', inkKey(), 'new-task-text')).toBeUndefined();
  });

  it.each(GENERAL_KEY_SCOPES)('toggles brainstorm mode with H in %s', scope => {
    expect(DEFAULT_KEY_BINDINGS.resolve('H', inkKey({ shift: true }), scope)).toBe('toggle-brainstorm');
  });

  it.each(Object.keys(TEXT_SCOPE_TARGETS) as TextKeyScope[])('leaves H as text in %s', scope => {
    expect(DEFAULT_KEY_BINDINGS.resolve('H', inkKey({ shift: true }), scope)).toBeUndefined();
  });

  it('folds, searches, moves between hunks, shows more, reloads and asks from the Files tab', () => {
    (['files', 'diff'] as const).forEach(scope => {
      expect(DEFAULT_KEY_BINDINGS.resolve('m', inkKey(), scope)).toBe('focus-file-chat');
      expect(DEFAULT_KEY_BINDINGS.resolve('u', inkKey(), scope)).toBe('refresh-changes');
      expect(DEFAULT_KEY_BINDINGS.resolve('a', inkKey(), scope)).toBe('approve');
      expect(DEFAULT_KEY_BINDINGS.resolve('L', inkKey({ shift: true }), scope)).toBe('show-log');
    });

    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'files')).toBe('nav-right');
    expect(DEFAULT_KEY_BINDINGS.resolve(' ', inkKey(), 'files')).toBe('toggle-folder');
    expect(DEFAULT_KEY_BINDINGS.resolve('/', inkKey(), 'files')).toBe('search');
    expect(DEFAULT_KEY_BINDINGS.resolve('/', inkKey(), 'diff')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('[', inkKey(), 'diff')).toBe('prev-hunk');
    expect(DEFAULT_KEY_BINDINGS.resolve(']', inkKey(), 'diff')).toBe('next-hunk');
    expect(DEFAULT_KEY_BINDINGS.resolve('e', inkKey(), 'diff')).toBe('show-more');
    expect(DEFAULT_KEY_BINDINGS.resolve('[', inkKey(), 'files')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('m', inkKey(), 'reader')).toBeUndefined();
  });

  it('keeps every key but enter and esc as text in the Files input', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('\r', inkKey({ return: true }), 'files-input')).toBe('send-file-chat');

    ['u', 'm', 'e', '[', ']', 'j', 'k', 'p', 'q', '?'].forEach(letter => {
      expect(DEFAULT_KEY_BINDINGS.resolve(letter, inkKey(), 'files-input')).toBeUndefined();
    });

    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ upArrow: true }), 'files-input')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('', inkKey({ tab: true }), 'files-input')).toBeUndefined();
  });

  it('toggles mouse mode with M wherever task keys work', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('M', inkKey({ shift: true }), 'dashboard')).toBe('toggle-mouse');
    expect(DEFAULT_KEY_BINDINGS.resolve('M', inkKey({ shift: true }), 'overview')).toBe('toggle-mouse');
  });

  it.each(['dashboard', 'gate', 'overview', 'diff'] as const)('switches the edit mode with V in %s', scope => {
    expect(DEFAULT_KEY_BINDINGS.resolve('V', inkKey({ shift: true }), scope)).toBe('toggle-edit-mode');
  });

  it.each(['prompt', 'input', 'files-input', 'new-task-text'] as const)('leaves V as text in %s', scope => {
    expect(DEFAULT_KEY_BINDINGS.resolve('V', inkKey({ shift: true }), scope)).toBeUndefined();
  });

  it.each(GENERAL_KEY_SCOPES)('asks for a layout with E, undoes it with U and resets it with 0 in %s', scope => {
    expect(layoutActions(scope)).toEqual(['ask-layout', 'undo-layout', 'reset-layout']);
  });

  it.each(Object.keys(TEXT_SCOPE_TARGETS) as TextKeyScope[])('leaves E, U and 0 as text in %s', scope => {
    expect(layoutActions(scope)).toEqual([undefined, undefined, undefined]);
  });
});

describe('the search key', () => {
  it('finds tasks with / in the list only', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('/', inkKey(), 'dashboard')).toBe('search');
    expect(DEFAULT_KEY_BINDINGS.resolve('/', inkKey(), 'tabs')).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.resolve('/', inkKey(), 'prompt')).toBeUndefined();
  });

  it('is in the list section of the ? overlay with the key that clears the search', () => {
    const keys = DEFAULT_KEY_BINDINGS.helpRows('list').map(row => row.key);

    expect(keys).toEqual(expect.arrayContaining(['/', 'esc']));
  });
});

describe('KEY_BINDINGS', () => {
  it('binds each (action, scope) pair once', () => {
    const pairs = KEY_BINDINGS.flatMap(binding => binding.scopes.map(scope => `${binding.action}@${scope}`));

    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('places every feature row once', () => {
    const rows = Object.values(KEY_FEATURES).flatMap((feature): readonly KeyBinding<KeyAction>[] => feature.bindings);
    const placed = rows.map(row => KEY_BINDINGS.filter(binding => binding === row).length);
    const sections = HELP_SECTIONS.map(section => section.id);

    expect(placed).toEqual(rows.map(() => 1));
    expect(sections).toEqual(expect.arrayContaining(rows.map(row => row.helpSection)));
  });

  it('keeps overlay descriptions under 70 characters', () => {
    expect(KEY_BINDINGS.filter(binding => binding.description.length >= 70)).toEqual([]);
  });

  it('names every Overview card in the descriptions of the card keys', () => {
    const cardRows = KEY_BINDINGS.filter(({ action }) => action === 'next-card' || action === 'prev-card');
    const text = cardRows.map(binding => binding.description).join('\n');

    expect(OVERVIEW_CARD_SPECS.filter(({ title }) => !text.includes(title))).toEqual([]);
  });

  it('names talk and stop in the footer or the ? overlay, for a running task whose header has no note', () => {
    const taskActions = DEFAULT_KEY_BINDINGS.helpRows('task-actions').map(row => row.key);
    const tabs = DEFAULT_KEY_BINDINGS.helpRows('tabs').map(row => row.key);

    expect(DEFAULT_KEY_BINDINGS.footer('tabs')).toContainEqual({ key: 't', label: 'talk' });
    expect(taskActions).toContain('s');
    expect(tabs).toContain('t');
  });

  it('reads the changes again with u on Overview', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('u', inkKey(), 'overview')).toBe('refresh-changes');
  });

  it('never says that up leaves an Overview card', () => {
    const overviewRows = KEY_BINDINGS.filter(binding => binding.scopes.includes('overview'));

    expect(overviewRows.filter(binding => binding.description.includes('at the top'))).toEqual([]);
  });

  it('puts at least one row in every help section', () => {
    HELP_SECTIONS.forEach(section => {
      expect(KEY_BINDINGS.some(binding => binding.helpSection === section.id)).toBe(true);
    });
  });
});

describe('DEFAULT_KEY_BINDINGS.footer', () => {
  it.each([
    { scope: 'dashboard', expected: 'enter open  m message  a approve  ? help' },
    { scope: 'prompt', expected: 'enter send  up/down move  esc leave prompt' },
    { scope: 'prompt-lost', expected: 'esc use the list keys' },
    { scope: 'gate', expected: 'enter pick  a submit  esc back to list  ? help' },
    { scope: 'gate-talk', expected: 'enter send  up/down scroll  esc leave input' },
    { scope: 'gate-tab', expected: 'enter pick  a submit  esc back to tabs  ? help' },
    { scope: 'gate-tab-prompt', expected: 'enter send  esc leave prompt' },
    { scope: 'gate-input', expected: 'enter/esc done' },
    { scope: 'gate-confirm', expected: 'y send  n/esc cancel' },
    { scope: 'tabs', expected: 'down enter tab  a approve  t talk  ? help' },
    { scope: 'overview', expected: 'tab/shift+tab card  up/down scroll  esc back to tabs  ? help' },
    { scope: 'text', expected: 'up/down scroll  esc back to tabs  ? help' },
    { scope: 'context', expected: 'up/down pick file  right/enter read it  esc back to tabs  ? help' },
    { scope: 'reader', expected: 'up/down scroll  esc back to context  ? help' },
    { scope: 'files', expected: 'right read diff  m ask  esc back to tabs  ? help' },
    { scope: 'diff', expected: '[/] hunk  m ask  esc back to files  ? help' },
    { scope: 'files-input', expected: 'enter send  esc leave input' },
    { scope: 'input', expected: 'enter send  up/down scroll  tab expand tools  esc leave input' },
    { scope: 'confirm', expected: 'y confirm  n/esc cancel  up/down scroll' },
    { scope: 'stage-pick', expected: 'left/right stage  enter resume  esc cancel' },
    { scope: 'graph', expected: 'up/down scroll  left/right tab  esc close' },
    { scope: 'decisions', expected: 'up/down scroll  left/right task  esc close' },
    { scope: 'help', expected: 'up/down scroll  any key close' },
    { scope: 'new-task-text', expected: 'enter create  ctrl+b brainstorm first  esc cancel' },
    { scope: 'control', expected: 'ctrl+\\ tasks' },
    { scope: 'control-ended', expected: 'ctrl+\\ tasks  enter restart' },
  ] as const)('lists the footer of $scope', ({ scope, expected }) => {
    expect(
      DEFAULT_KEY_BINDINGS.footer(scope)
        .map(entry => `${entry.key} ${entry.label}`)
        .join('  ')
    ).toBe(expected);
  });

  it.each(KEY_SCOPES)('shows at most four hints in %s, whatever the selected task', scope => {
    expect(DEFAULT_KEY_BINDINGS.footer(scope, { pauseEffect: 'pause' }).length).toBeLessThanOrEqual(4);
  });

  it.each(GENERAL_KEY_SCOPES)('names the help key last in %s, where it opens the rest', scope => {
    expect(DEFAULT_KEY_BINDINGS.footer(scope).at(-1)).toEqual({ key: '?', label: 'help' });
  });
});

describe('the help sections of the task list', () => {
  const actionsIn = (section: HelpSectionId) =>
    KEY_BINDINGS.filter(row => row.helpSection === section).map(row => row.action);

  it('groups the keys by navigation, queue, task actions and views', () => {
    expect(actionsIn('list')).toEqual(expect.arrayContaining(['up', 'down', 'open-view', 'search', 'focus-gate']));
    expect(actionsIn('queue')).toEqual(['queue-up', 'queue-down', 'queue-top', 'queue-bottom', 'new']);

    expect(actionsIn('task-actions')).toEqual(
      expect.arrayContaining(['cancel-task', 'approve', 'pause', 'resume-from'])
    );

    expect(actionsIn('views')).toEqual(
      expect.arrayContaining(['toggle-task-graph', 'graph', 'decisions', 'split-reset'])
    );
  });

  it.each(KEY_SCOPES)('lists every key of %s', scope => {
    const listed = HELP_SECTIONS.flatMap(section => actionsIn(section.id));

    expect(listed).toEqual(
      expect.arrayContaining(DEFAULT_KEY_BINDINGS.inScope(scope).map(binding => binding.row.action))
    );
  });
});
