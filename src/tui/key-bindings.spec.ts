import type { Key } from 'ink';
import { describe, expect, it } from 'vitest';

import { inkKey } from '../testing/ink-key.js';
import {
  bindingsInScope,
  footerEntries,
  HELP_SECTIONS,
  KEY_BINDINGS,
  keyText,
  REORDER_TERMINAL_NOTE,
  resolveKeyAction,
  type KeyScope,
} from './key-bindings.js';

describe('keyText', () => {
  it("returns the overlay key of the action's row", () => {
    expect(keyText('pause')).toBe('p');
    expect(keyText('show-log')).toBe('L');
    expect(keyText('approve')).toBe('a');
  });
});

describe('resolveKeyAction', () => {
  it('approves with a in the list and the task view and toggles done tasks with A in the list only', () => {
    expect(resolveKeyAction('a', inkKey(), 'list')).toBe('approve');
    expect(resolveKeyAction('a', inkKey(), 'tabs')).toBe('approve');
    expect(resolveKeyAction('a', inkKey(), 'reader')).toBe('approve');
    expect(resolveKeyAction('A', inkKey({ shift: true }), 'list')).toBe('all');
    expect(resolveKeyAction('A', inkKey({ shift: true }), 'tabs')).toBeUndefined();
  });

  it('opens the task view with enter from the list, and enter focuses the tab from the tab bar', () => {
    expect(resolveKeyAction('\r', inkKey({ return: true }), 'list')).toBe('open-view');
    expect(resolveKeyAction('\r', inkKey({ return: true }), 'tabs')).toBe('nav-down');
    expect(resolveKeyAction('\r', inkKey({ return: true }), 'files')).toBe('nav-right');
    expect(resolveKeyAction('\r', inkKey({ return: true }), 'input')).toBe('send-message');
    expect(resolveKeyAction('\r', inkKey({ return: true }), 'confirm')).toBeUndefined();
  });

  it('gives esc a meaning at every task view level and in the prompt, not in the list', () => {
    expect(resolveKeyAction('', inkKey({ escape: true }), 'list')).toBeUndefined();
    const scopes: KeyScope[] = ['tabs', 'overview', 'text', 'files', 'reader', 'input'];
    expect(scopes.map((scope) => resolveKeyAction('', inkKey({ escape: true }), scope))).toEqual(scopes.map(() => 'nav-back'));
    expect(resolveKeyAction('', inkKey({ escape: true }), 'confirm')).toBe('confirm-no');
  });

  it('reads n as new task in the list and as cancel in the prompt', () => {
    expect(resolveKeyAction('n', inkKey(), 'list')).toBe('new');
    expect(resolveKeyAction('n', inkKey(), 'confirm')).toBe('confirm-no');
    expect(resolveKeyAction('y', inkKey(), 'confirm')).toBe('confirm-yes');
    expect(resolveKeyAction('q', inkKey(), 'confirm')).toBeUndefined();
  });

  it('moves the selection in the list and navigates by focus level in the view', () => {
    expect(resolveKeyAction('j', inkKey(), 'list')).toBe('down');
    expect(resolveKeyAction('j', inkKey(), 'text')).toBe('nav-down');
    expect(resolveKeyAction('', inkKey({ upArrow: true }), 'overview')).toBe('nav-up');
    expect(resolveKeyAction('h', inkKey(), 'tabs')).toBe('nav-left');
    expect(resolveKeyAction('', inkKey({ rightArrow: true }), 'tabs')).toBe('nav-right');
    expect(resolveKeyAction('l', inkKey(), 'files')).toBe('nav-right');
    expect(resolveKeyAction('l', inkKey(), 'text')).toBeUndefined();
    expect(resolveKeyAction('l', inkKey(), 'list')).toBeUndefined();
  });

  it('moves the dashboard divider with < and > and resets it with = in the list only', () => {
    expect(resolveKeyAction('<', inkKey(), 'list')).toBe('split-narrow');
    expect(resolveKeyAction('>', inkKey(), 'list')).toBe('split-widen');
    expect(resolveKeyAction('=', inkKey(), 'list')).toBe('split-reset');
    expect(resolveKeyAction('>', inkKey(), 'tabs')).toBeUndefined();
    expect(footerEntries('list')).toContainEqual({ key: '</>/=', label: 'resize' });
  });

  it('opens the graph with g from the list only, and scrolls or closes it inside', () => {
    expect(resolveKeyAction('g', inkKey(), 'list')).toBe('graph');
    expect(resolveKeyAction('g', inkKey(), 'tabs')).toBeUndefined();
    expect(resolveKeyAction('j', inkKey(), 'graph')).toBe('graph-scroll-down');
    expect(resolveKeyAction('', inkKey({ upArrow: true }), 'graph')).toBe('graph-scroll-up');
    expect(resolveKeyAction('', inkKey({ escape: true }), 'graph')).toBe('graph-close');
    expect(resolveKeyAction('q', inkKey(), 'graph')).toBeUndefined();
  });

  it('reorders with shift or option arrows and capital letters, and selects with plain arrows and k/j', () => {
    expect(resolveKeyAction('', inkKey({ upArrow: true }), 'list')).toBe('up');
    expect(resolveKeyAction('k', inkKey(), 'list')).toBe('up');
    expect(resolveKeyAction('j', inkKey(), 'list')).toBe('down');
    expect(resolveKeyAction('', inkKey({ upArrow: true, shift: true }), 'list')).toBe('queue-up');
    expect(resolveKeyAction('', inkKey({ upArrow: true, meta: true }), 'list')).toBe('queue-up');
    expect(resolveKeyAction('K', inkKey({ shift: true }), 'list')).toBe('queue-up');
    expect(resolveKeyAction('', inkKey({ downArrow: true, shift: true }), 'list')).toBe('queue-down');
    expect(resolveKeyAction('J', inkKey({ shift: true }), 'list')).toBe('queue-down');
    expect(resolveKeyAction('', inkKey({ home: true, shift: true }), 'list')).toBe('queue-top');
    expect(resolveKeyAction('T', inkKey({ shift: true }), 'list')).toBe('queue-top');
    expect(resolveKeyAction('', inkKey({ end: true, shift: true }), 'list')).toBe('queue-bottom');
    expect(resolveKeyAction('B', inkKey({ shift: true }), 'list')).toBe('queue-bottom');
    expect(resolveKeyAction('t', inkKey(), 'list')).toBe('talk');
    expect(resolveKeyAction('K', inkKey({ shift: true }), 'tabs')).toBeUndefined();
  });

  it('opens the stage picker with b wherever task keys work and drives it with its own keys', () => {
    expect(resolveKeyAction('b', inkKey(), 'list')).toBe('resume-from');
    expect(resolveKeyAction('b', inkKey(), 'tabs')).toBe('resume-from');
    expect(resolveKeyAction('b', inkKey(), 'input')).toBeUndefined();
    expect(resolveKeyAction('', inkKey({ leftArrow: true }), 'stage-pick')).toBe('stage-prev');
    expect(resolveKeyAction('h', inkKey(), 'stage-pick')).toBe('stage-prev');
    expect(resolveKeyAction('', inkKey({ rightArrow: true }), 'stage-pick')).toBe('stage-next');
    expect(resolveKeyAction('l', inkKey(), 'stage-pick')).toBe('stage-next');
    expect(resolveKeyAction('\r', inkKey({ return: true }), 'stage-pick')).toBe('stage-resume');
    expect(resolveKeyAction('', inkKey({ escape: true }), 'stage-pick')).toBe('stage-cancel');
    expect(resolveKeyAction('q', inkKey(), 'stage-pick')).toBeUndefined();
    expect(resolveKeyAction('b', inkKey(), 'stage-pick')).toBeUndefined();
  });

  it('switches graph tabs with left/right or h/l inside the graph only', () => {
    expect(resolveKeyAction('', inkKey({ leftArrow: true }), 'graph')).toBe('graph-tab');
    expect(resolveKeyAction('', inkKey({ rightArrow: true }), 'graph')).toBe('graph-tab');
    expect(resolveKeyAction('h', inkKey(), 'graph')).toBe('graph-tab');
    expect(resolveKeyAction('l', inkKey(), 'graph')).toBe('graph-tab');
    expect(resolveKeyAction('l', inkKey(), 'list')).toBeUndefined();
  });

  it('cancels with x and cleans with W in the list and the task view, not in the inputs', () => {
    (['list', 'tabs', 'overview', 'text', 'files', 'reader'] as const).forEach((scope) => {
      expect(resolveKeyAction('x', inkKey(), scope)).toBe('cancel-task');
      expect(resolveKeyAction('W', inkKey({ shift: true }), scope)).toBe('clean');
    });
    expect(resolveKeyAction('x', inkKey(), 'input')).toBeUndefined();
    expect(resolveKeyAction('x', inkKey(), 'prompt')).toBeUndefined();
    expect(keyText('cancel-task')).toBe('x');
    expect(keyText('clean')).toBe('W');
  });

  it('keeps every line of the terminal note under 70 characters', () => {
    expect(REORDER_TERMINAL_NOTE.split('\n').filter((line) => line.length >= 70)).toEqual([]);
  });

  it('opens the Log with L in the task view but not in the list or the input', () => {
    expect(resolveKeyAction('L', inkKey({ shift: true }), 'tabs')).toBe('show-log');
    expect(resolveKeyAction('L', inkKey({ shift: true }), 'reader')).toBe('show-log');
    expect(resolveKeyAction('L', inkKey({ shift: true }), 'list')).toBeUndefined();
    expect(resolveKeyAction('L', inkKey({ shift: true }), 'input')).toBeUndefined();
  });

  it('resolves letters to nothing in the input scope, so they stay text', () => {
    ['k', 'j', 'a', 'q', 't', '?', 'M', 'L'].forEach((letter) => {
      expect(resolveKeyAction(letter, inkKey(), 'input')).toBeUndefined();
    });
    expect(resolveKeyAction('', inkKey({ tab: true }), 'input')).toBe('toggle-tools');
    expect(resolveKeyAction('', inkKey({ upArrow: true }), 'input')).toBe('nav-up');
  });

  it('scrolls the help with up/down and closes it on any other key', () => {
    expect(resolveKeyAction('j', inkKey(), 'help')).toBe('nav-down');
    expect(resolveKeyAction('', inkKey({ upArrow: true }), 'help')).toBe('nav-up');
    expect(resolveKeyAction('x', inkKey(), 'help')).toBe('help-close');
    expect(resolveKeyAction('', inkKey({ escape: true }), 'help')).toBe('help-close');
  });

  it('focuses the prompt with m, toggles internals with i and refreshes changes with u in the list only', () => {
    expect(resolveKeyAction('m', inkKey(), 'list')).toBe('focus-prompt');
    expect(resolveKeyAction('i', inkKey(), 'list')).toBe('toggle-internals');
    expect(resolveKeyAction('u', inkKey(), 'list')).toBe('refresh-changes');
    expect(resolveKeyAction('m', inkKey(), 'tabs')).toBeUndefined();
    expect(resolveKeyAction('i', inkKey(), 'tabs')).toBeUndefined();
  });

  it('sends with enter, leaves with esc and moves with arrows in the prompt, where letters stay text', () => {
    expect(resolveKeyAction('\r', inkKey({ return: true }), 'prompt')).toBe('send-prompt');
    expect(resolveKeyAction('', inkKey({ escape: true }), 'prompt')).toBe('leave-prompt');
    expect(resolveKeyAction('', inkKey({ upArrow: true }), 'prompt')).toBe('up');
    expect(resolveKeyAction('', inkKey({ downArrow: true }), 'prompt')).toBe('down');
    ['m', 'i', 'u', 'k', 'j', 'a', 'q', 't', '?'].forEach((letter) => {
      expect(resolveKeyAction(letter, inkKey(), 'prompt')).toBeUndefined();
    });
  });

  it('chooses with left/right and h/l, picks with enter and cancels with esc in the new-task form', () => {
    expect(resolveKeyAction('', inkKey({ leftArrow: true }), 'new-task-choice')).toBe('form-prev');
    expect(resolveKeyAction('h', inkKey(), 'new-task-choice')).toBe('form-prev');
    expect(resolveKeyAction('', inkKey({ rightArrow: true }), 'new-task-choice')).toBe('form-next');
    expect(resolveKeyAction('l', inkKey(), 'new-task-choice')).toBe('form-next');
    expect(resolveKeyAction('\r', inkKey({ return: true }), 'new-task-choice')).toBe('form-pick');
    expect(resolveKeyAction('', inkKey({ escape: true }), 'new-task-choice')).toBe('form-cancel');
    expect(resolveKeyAction('q', inkKey(), 'new-task-choice')).toBeUndefined();
    expect(resolveKeyAction('\r', inkKey({ return: true }), 'new-task-text')).toBe('form-submit-text');
    expect(resolveKeyAction('', inkKey({ escape: true }), 'new-task-text')).toBe('form-cancel');
    expect(resolveKeyAction('h', inkKey(), 'new-task-text')).toBeUndefined();
  });

  it('toggles mouse mode with M wherever task keys work', () => {
    expect(resolveKeyAction('M', inkKey({ shift: true }), 'list')).toBe('toggle-mouse');
    expect(resolveKeyAction('M', inkKey({ shift: true }), 'overview')).toBe('toggle-mouse');
  });
});

const SCOPES: readonly KeyScope[] = [
  'list',
  'prompt',
  'tabs',
  'overview',
  'text',
  'files',
  'reader',
  'input',
  'confirm',
  'stage-pick',
  'graph',
  'help',
  'new-task-text',
  'new-task-choice',
];

const SAMPLE_KEYS: readonly { readonly input: string; readonly key: Key }[] = [
  { input: '', key: inkKey({ upArrow: true }) },
  { input: '', key: inkKey({ downArrow: true }) },
  { input: '', key: inkKey({ leftArrow: true }) },
  { input: '', key: inkKey({ rightArrow: true }) },
  { input: '', key: inkKey({ return: true }) },
  { input: '', key: inkKey({ escape: true }) },
  { input: '', key: inkKey({ tab: true }) },
  ...['h', 'j', 'k', 'l', 'a', 'q', 'c', 'o', 'g', 'm', 'i', 'u', 'x'].map((input) => ({ input, key: inkKey() })),
  ...['M', 'L', 'A', 'R', 'W'].map((input) => ({ input, key: inkKey({ shift: true }) })),
];

describe('KEY_BINDINGS', () => {
  it('binds each (action, scope) pair once', () => {
    const pairs = KEY_BINDINGS.flatMap((binding) => binding.scopes.map((scope) => `${binding.action}@${scope}`));

    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it.each(SCOPES)('has no two rows in scope %s that match the same key', (scope) => {
    SAMPLE_KEYS.forEach(({ input, key }) => {
      const matching = bindingsInScope(scope).filter((binding) => binding.matches(input, key));
      expect(matching.length).toBeLessThanOrEqual(1);
    });
  });

  it('keeps overlay descriptions under 70 characters', () => {
    expect(KEY_BINDINGS.filter((binding) => binding.description.length >= 70)).toEqual([]);
  });

  it('puts at least one row in every help section', () => {
    HELP_SECTIONS.forEach((section) => {
      expect(KEY_BINDINGS.some((binding) => binding.helpSection === section.id)).toBe(true);
    });
  });
});

describe('footerEntries', () => {
  it.each([
    { scope: 'list', expected: 'up/down move  enter open  J/K reorder  m say  a approve  t talk  b back to stage  g graph  ? help  </>/= resize' },
    { scope: 'prompt', expected: 'enter send  up/down move  esc leave prompt' },
    { scope: 'tabs', expected: 'left/right tab  down enter tab  esc back  a approve  t talk  b back to stage  ? help' },
    { scope: 'overview', expected: 'up/down select link  esc back to tabs  c copy  o open' },
    { scope: 'text', expected: 'up/down scroll  esc back to tabs' },
    { scope: 'files', expected: 'up/down pick file  right/enter read it  esc back to tabs' },
    { scope: 'reader', expected: 'up/down scroll  esc back to files' },
    { scope: 'input', expected: 'enter send  up/down scroll  tab expand tools  esc leave input' },
    { scope: 'confirm', expected: 'y approve  n/esc cancel' },
    { scope: 'stage-pick', expected: 'left/right stage  enter resume  esc cancel' },
    { scope: 'graph', expected: 'up/down scroll  left/right tab  esc close' },
    { scope: 'help', expected: 'up/down scroll  any key close' },
    { scope: 'new-task-text', expected: 'enter next  esc cancel' },
    { scope: 'new-task-choice', expected: 'left/right choose  enter pick  esc cancel' },
  ] as const)('lists the footer of $scope', ({ scope, expected }) => {
    expect(
      footerEntries(scope)
        .map((entry) => `${entry.key} ${entry.label}`)
        .join('  '),
    ).toBe(expected);
  });
});
