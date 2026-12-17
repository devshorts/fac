import { describe, expect, expectTypeOf, it } from 'vitest';

import type { KeyActionHandler } from '../key-feature.js';

import { inkKey } from '../../testing/ink-key.js';
import { customKeys } from '../../testing/key-overrides.js';
import { DEFAULT_KEY_BINDINGS } from '../key-binding-set.js';
import { GATE_TALK_KEYS, type GateTalkAction } from './gate-talk-keys.js';

describe('GATE_TALK_KEYS', () => {
  it('requires a handler and a flag per action', () => {
    expectTypeOf(GATE_TALK_KEYS.handlers).returns.toEqualTypeOf<Record<GateTalkAction, KeyActionHandler>>();
    expectTypeOf(GATE_TALK_KEYS.changesTasks).toEqualTypeOf<Readonly<Record<GateTalkAction, boolean>>>();
  });

  it('changes no task', () => {
    expect(Object.values(GATE_TALK_KEYS.changesTasks)).toEqual([false, false, false, false]);
  });

  it('focuses the input with t in the gate questions and leaves t unbound in the list', () => {
    expect(DEFAULT_KEY_BINDINGS.resolve('t', inkKey(), 'gate')).toBe('gate-talk-focus');
    expect(DEFAULT_KEY_BINDINGS.resolve('t', inkKey(), 'dashboard')).toBeUndefined();
  });

  it('sends with enter, scrolls with up and down, leaves with esc and takes letters as text', () => {
    const resolve = (input: string, key = inkKey()) => DEFAULT_KEY_BINDINGS.resolve(input, key, 'gate-talk');

    expect(resolve('\r', inkKey({ return: true }))).toBe('send-message');
    expect(resolve('', inkKey({ upArrow: true }))).toBe('gate-talk-up');
    expect(resolve('', inkKey({ downArrow: true }))).toBe('gate-talk-down');
    expect(resolve('', inkKey({ escape: true }))).toBe('gate-talk-leave');

    expect(['t', 'a', 'm', 'q', 'k', 'j', '?'].map(letter => resolve(letter))).toEqual(
      Array.from({ length: 7 }, () => undefined)
    );
  });

  it('lists its keys in a help section of its own', () => {
    expect(DEFAULT_KEY_BINDINGS.helpRows('gate-talk')).toEqual([
      { key: 't', description: 'In the gate questions: talk to the agent; the gate stays open' },
      { key: 'enter', description: 'Send the message; the gate stays open' },
      { key: 'up', description: 'Scroll the conversation up' },
      { key: 'down', description: 'Scroll the conversation down' },
      { key: 'esc', description: 'Leave the message input; the draft stays' },
    ]);
  });

  it('reports t when the user gave it to another action', () => {
    expect(customKeys({ gate: { quit: ['t'] } }).conflicts()).toEqual([
      { scope: 'gate', key: 't', actions: ['gate-talk-focus', 'quit'] },
    ]);
  });
});
