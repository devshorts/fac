import { describe, expect, it } from 'vitest';

import { objectContaining } from '../testing/asymmetric-matchers.js';
import { inkKey } from '../testing/ink-key.js';
import { CUSTOM_KEYS_FILE, customKeys } from '../testing/key-overrides.js';
import { DEFAULT_KEY_BINDINGS, type KeyBindingSet } from './key-binding-set.js';
import { ANY_OTHER_KEY } from './key-binding.js';
import { KEY_BINDINGS } from './key-bindings.js';
import { KEY_SCOPES, type KeyScope } from './key-scopes.js';
import { parseKeySpec } from './key-spec.js';

function footerText(keys: KeyBindingSet, scope: KeyScope): string {
  return keys
    .footer(scope)
    .map(item => `${item.key} ${item.label}`)
    .join('  ');
}

describe('the default key table', () => {
  it('writes every key in canonical form', () => {
    const texts = KEY_BINDINGS.flatMap(row => (row.keys === ANY_OTHER_KEY ? [] : row.keys));

    expect(texts.map(parseKeySpec)).toEqual(texts.map(text => ({ ok: true, value: objectContaining({ text }) })));
  });

  it('has no two actions on one key in a scope', () => {
    expect(DEFAULT_KEY_BINDINGS.conflicts()).toEqual([]);
  });

  it('shows footer actions only in scopes that have them', () => {
    const missing = KEY_BINDINGS.flatMap(row =>
      (row.footer?.actions ?? []).flatMap(action =>
        (row.footer?.scopes ?? row.scopes).filter(scope => DEFAULT_KEY_BINDINGS.keyText(action, scope) === undefined)
      )
    );

    expect(missing).toEqual([]);
  });

  it('gives every scope at least one action', () => {
    expect(KEY_SCOPES.filter(scope => DEFAULT_KEY_BINDINGS.inScope(scope).length === 0)).toEqual([]);
  });
});

describe('KeyBindingSet.withOverrides', () => {
  it('replaces the keys of the named action in the named scope only', () => {
    const keys = customKeys({ dashboard: { approve: ['g'], graph: ['G'] } });

    expect(keys.resolve('g', inkKey(), 'dashboard')).toBe('approve');
    expect(keys.resolve('G', inkKey({ shift: true }), 'dashboard')).toBe('graph');
    expect(keys.resolve('a', inkKey(), 'dashboard')).toBeUndefined();
    expect(keys.resolve('a', inkKey(), 'tabs')).toBe('approve');
    expect(keys.resolve('r', inkKey(), 'dashboard')).toBe('reply');
  });

  it("marks overridden bindings as the user's", () => {
    const bindings = customKeys({ dashboard: { approve: ['g'] } }).inScope('dashboard');

    expect(bindings.filter(binding => binding.source === 'user').map(binding => binding.row.action)).toEqual([
      'approve',
    ]);
  });

  it('names the file only when it sets an action', () => {
    expect(customKeys({ dashboard: { approve: [] } }).customKeysFile).toBe(CUSTOM_KEYS_FILE);
    expect(customKeys({ dashboard: {} }).customKeysFile).toBeUndefined();
    expect(DEFAULT_KEY_BINDINGS.customKeysFile).toBeUndefined();
  });

  it('refuses an action the scope lacks and an action that takes any other key', () => {
    expect(() => customKeys({ confirm: { approve: ['g'] } })).toThrow('confirm has no remappable action approve');
    expect(() => customKeys({ help: { 'help-close': ['x'] } })).toThrow('help has no remappable action help-close');
  });

  it('prefers a key bound in the help over closing it', () => {
    const keys = customKeys({ help: { 'nav-down': ['x'] } });

    expect(keys.resolve('x', inkKey(), 'help')).toBe('nav-down');
    expect(keys.resolve('j', inkKey(), 'help')).toBe('help-close');
  });
});

describe('KeyBindingSet.firstKeys', () => {
  it('joins the first key of each action and leaves out unbound ones', () => {
    const keys = customKeys({ confirm: { 'confirm-yes': [] } });

    expect(DEFAULT_KEY_BINDINGS.firstKeys(['confirm-yes', 'confirm-no'], 'confirm')).toBe('y/n');
    expect(keys.firstKeys(['confirm-yes', 'confirm-no'], 'confirm')).toBe('n');
  });

  it('is undefined when every action is unbound', () => {
    const keys = customKeys({ confirm: { 'confirm-yes': [], 'confirm-no': [] } });

    expect(keys.firstKeys(['confirm-yes', 'confirm-no'], 'confirm')).toBeUndefined();
  });
});

describe('KeyBindingSet.keyText and firstKey', () => {
  const keys = customKeys({ dashboard: { approve: ['g', 'ctrl+a'], 'reply-editor': [] } });

  it('joins every key, or gives only the first', () => {
    expect(keys.keyText('approve', 'dashboard')).toBe('g/ctrl+a');
    expect(keys.firstKey('approve', 'dashboard')).toBe('g');
    expect(keys.keyText('help-close', 'help')).toBe('any other key');
  });

  it('has no text for an unbound action or one the scope lacks', () => {
    expect(keys.keyText('reply-editor', 'dashboard')).toBeUndefined();
    expect(keys.firstKey('reply-editor', 'dashboard')).toBeUndefined();
    expect(keys.keyText('approve', 'confirm')).toBeUndefined();
  });
});

describe('KeyBindingSet.footer', () => {
  it('shows the keys in effect', () => {
    expect(footerText(customKeys({ dashboard: { approve: ['g'], graph: ['G'] } }), 'dashboard')).toBe(
      'enter open  m say  g approve  ? help'
    );
  });

  it.each([
    { name: 'one action of a pair', overrides: { 'nav-down': [] }, expected: 'tab/shift+tab card  up scroll  esc' },
    {
      name: 'both actions of a pair',
      overrides: { 'nav-up': [], 'nav-down': [] },
      expected: 'tab/shift+tab card  esc',
    },
  ])('drops $name when unbound', ({ overrides: overview, expected }) => {
    expect(footerText(customKeys({ overview }), 'overview').startsWith(expected)).toBe(true);
  });

  it('labels the send key of the dashboard prompt by whether the prompt is empty', () => {
    const keys = customKeys({ prompt: { 'send-prompt': ['ctrl+n'] } });

    expect(keys.footer('prompt', { inputEmpty: true })).toContainEqual({ key: 'ctrl+n', label: 'open' });
    expect(keys.footer('prompt', { inputEmpty: false })).toContainEqual({ key: 'ctrl+n', label: 'send' });
  });

  it.each(['input', 'files-input'] as const)('keeps the send label of an empty %s', scope => {
    expect(DEFAULT_KEY_BINDINGS.footer(scope, { inputEmpty: true })).toEqual(DEFAULT_KEY_BINDINGS.footer(scope));
  });

  it('leaves out the items of hidden actions', () => {
    const shown = DEFAULT_KEY_BINDINGS.footer('dashboard', { hidden: ['focus-prompt', 'approve'] });

    expect(shown).toEqual(
      DEFAULT_KEY_BINDINGS.footer('dashboard').filter(({ label }) => label !== 'say' && label !== 'approve')
    );
  });

  it('names the key that talks to the agent only while the talk pane shows', () => {
    const talk = { key: 't', label: 'talk' };

    expect(DEFAULT_KEY_BINDINGS.footer('dashboard')).not.toContainEqual(talk);

    expect(DEFAULT_KEY_BINDINGS.footer('dashboard', { gateTalk: true }).map(({ key }) => key)).toEqual([
      'enter',
      'm',
      't',
      'a',
      '?',
    ]);

    expect(DEFAULT_KEY_BINDINGS.footer('gate')).not.toContainEqual(talk);

    expect(DEFAULT_KEY_BINDINGS.footer('gate', { gateTalk: true }).slice(-2)).toEqual([
      talk,
      { key: '?', label: 'help' },
    ]);
  });

  it('names what the submit key does in a gate with no questions', () => {
    expect(DEFAULT_KEY_BINDINGS.footer('gate')).toContainEqual({ key: 'a', label: 'submit' });
    expect(DEFAULT_KEY_BINDINGS.footer('gate', { noQuestions: true })).toContainEqual({ key: 'a', label: 'approve' });
  });
});

describe('KeyBindingSet.helpRows', () => {
  it('lists every key of a row', () => {
    expect(DEFAULT_KEY_BINDINGS.helpRows('list')[0]).toEqual({ key: 'up/k', description: 'Select the previous task' });

    expect(DEFAULT_KEY_BINDINGS.helpRows('queue')).toContainEqual({
      key: 'K/shift+up/alt+up',
      description: 'Move the queued task up one place',
    });

    expect(DEFAULT_KEY_BINDINGS.helpRows('help')).toContainEqual({
      key: 'any other key',
      description: 'Close this help',
    });
  });

  it('splits a row whose contexts have different keys and marks unbound ones', () => {
    const keys = customKeys({ dashboard: { approve: ['g'], graph: ['G'], 'reply-editor': [] } });
    const rows = keys.helpRows('task-actions');

    expect(rows.slice(1, 3)).toEqual([
      { key: 'g', description: 'Approve the gate the task waits on (asks first) (in dashboard)' },
      {
        key: 'a',
        description:
          'Approve the gate the task waits on (asks first) (in tabs, overview, text, context, reader, files, diff)',
      },
    ]);

    expect(rows).toContainEqual({
      key: '(none)',
      description: 'Reply to the gate with a longer answer written in $EDITOR (in dashboard)',
    });
  });

  it('does not split a row whose contexts all changed to the same keys', () => {
    const remapped = { tabs: { 'toggle-tools': ['ctrl+t'] }, input: { 'toggle-tools': ['ctrl+t'] } };

    expect(customKeys(remapped).helpRows('input')).toContainEqual({
      key: 'ctrl+t',
      description: 'Expand or collapse folded tool runs in Chat',
    });
  });
});

describe('KeyBindingSet.conflicts', () => {
  it('names the key and both actions in table order', () => {
    expect(customKeys({ dashboard: { approve: ['g'] } }).conflicts()).toEqual([
      { scope: 'dashboard', key: 'g', actions: ['approve', 'graph'] },
    ]);
  });

  it('treats shift+k and K as one key, and the same key in two scopes as none', () => {
    expect(customKeys({ dashboard: { reply: ['shift+k'] } }).conflicts()).toEqual([
      { scope: 'dashboard', key: 'K', actions: ['queue-up', 'reply'] },
    ]);

    expect(customKeys({ tabs: { approve: ['g'] } }).conflicts()).toEqual([]);
  });

  it('ignores a key listed twice for one action', () => {
    expect(customKeys({ dashboard: { approve: ['a', 'a'] } }).conflicts()).toEqual([]);
  });
});
