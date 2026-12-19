import type { Key } from 'ink';

import { describe, expect, it } from 'vitest';

import type { ControlSessionState } from './control-session.js';

import { inkKey } from '../../testing/ink-key.js';
import { customKeys } from '../../testing/key-overrides.js';
import { DEFAULT_KEY_BINDINGS } from '../key-binding-set.js';
import { controlScope, switchKeyBytes, tabKeyOutcome, type TuiTab } from './tab-keys.js';

const RUNNING: ControlSessionState = { kind: 'running', pid: 42 };
const ENDED: ControlSessionState = { kind: 'ended', exitCode: 3 };
const FAILED: ControlSessionState = { kind: 'failed', message: 'not found' };
const CTRL_BACKSLASH = { input: '\\', key: inkKey({ ctrl: true }) };
const ENTER = { input: '\r', key: inkKey({ return: true }) };
const CTRL_C = { input: 'c', key: inkKey({ ctrl: true }) };

describe('controlScope', () => {
  it.each([
    { state: RUNNING, expected: 'control' },
    { state: ENDED, expected: 'control-ended' },
    { state: FAILED, expected: 'control-ended' },
  ] as const)('is $expected while the session is $state.kind', ({ state, expected }) => {
    expect(controlScope(state)).toBe(expected);
  });
});

describe('tabKeyOutcome', () => {
  const outcome = (press: { input: string; key: Key }, tab: TuiTab, state: ControlSessionState) =>
    tabKeyOutcome({ ...press, tab, state, keys: DEFAULT_KEY_BINDINGS });

  it.each(['tasks', 'control'] as const)('switches on ctrl+\\ from the %s tab', tab => {
    expect(outcome(CTRL_BACKSLASH, tab, RUNNING)).toEqual({ kind: 'switch' });
  });

  it('switches on ctrl+\\ from the control tab after the session ended', () => {
    expect(outcome(CTRL_BACKSLASH, 'control', ENDED)).toEqual({ kind: 'switch' });
  });

  it.each([ENDED, FAILED])('restarts on enter in the control tab once the session is $kind', state => {
    expect(outcome(ENTER, 'control', state)).toEqual({ kind: 'restart' });
  });

  it('leaves enter to the session while it runs', () => {
    expect(outcome(ENTER, 'control', RUNNING)).toEqual({ kind: 'none' });
  });

  it('leaves enter to the task list on the tasks tab, even when the session ended', () => {
    expect(outcome(ENTER, 'tasks', ENDED)).toEqual({ kind: 'none' });
  });

  it('quits on ctrl+c on the tasks tab', () => {
    expect(outcome(CTRL_C, 'tasks', RUNNING)).toEqual({ kind: 'quit' });
  });

  it('leaves ctrl+c to the session on the control tab', () => {
    expect(outcome(CTRL_C, 'control', RUNNING)).toEqual({ kind: 'none' });
  });

  it('ignores other keys', () => {
    expect(outcome({ input: 'q', key: inkKey() }, 'tasks', RUNNING)).toEqual({ kind: 'none' });
  });
});

describe('switchKeyBytes', () => {
  it('is the byte of ctrl+\\ by default', () => {
    expect(switchKeyBytes(DEFAULT_KEY_BINDINGS)).toEqual(['\u001C']);
  });

  it('is the byte of a ctrl+letter binding', () => {
    expect(switchKeyBytes(customKeys({ control: { 'switch-tab': ['ctrl+g'] } }))).toEqual(['\u0007']);
  });

  it('is empty for a named key, whose bytes reach the session', () => {
    expect(switchKeyBytes(customKeys({ control: { 'switch-tab': ['pagedown'] } }))).toEqual([]);
  });

  it('is empty for a ctrl+alt chord', () => {
    expect(switchKeyBytes(customKeys({ control: { 'switch-tab': ['ctrl+alt+g'] } }))).toEqual([]);
  });
});
