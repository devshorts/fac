import { Box, Text, useApp, useStdin, useWindowSize } from 'ink';
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';

import type { KeyBindingSet } from '../key-binding-set.js';
import type { ControlSession, ControlSessionState } from './control-session.js';

import { withoutMouseReports } from '../terminal/mouse-events.js';
import { StdinReadTap } from '../terminal/stdin-read-tap.js';
import { TerminalInputEnabledContext, useTerminalInput } from '../terminal/terminal-input.js';
import { ControlPane, TAB_BAR_ROWS } from './control-pane.js';
import { CONTROL_TAB_KEYS } from './control-tab-keys.js';
import { controlScope, switchKeyBytes, tabKeyOutcome, type TuiTab } from './tab-keys.js';

export interface TuiTabsProps {
  readonly session: ControlSession;
  readonly keyBindings: KeyBindingSet;
  /** App, kept mounted on both tabs so its selection and drafts survive a switch. */
  readonly children: ReactNode;
}

const TABS: readonly TuiTab[] = ['tasks', 'control'];

function sessionNotice(state: ControlSessionState): string | undefined {
  switch (state.kind) {
    case 'running':
      return undefined;
    case 'ended':
      return `session ended (exit ${state.exitCode})`;
    case 'failed':
      return `could not start: ${state.message}`;
  }
}

function footerText(tab: TuiTab, state: ControlSessionState, keys: KeyBindingSet): string {
  if (tab === 'tasks') {
    const key = keys.firstKey('switch-tab', 'control');

    return key === undefined ? '' : `${key} control`;
  }

  return keys
    .footer(controlScope(state))
    .map(item => `${item.key} ${item.label}`)
    .join('  ');
}

function TabBar({ tab, state, keys }: { tab: TuiTab; state: ControlSessionState; keys: KeyBindingSet }): ReactElement {
  const notice = sessionNotice(state);

  return (
    <Text wrap="truncate">
      {TABS.map((name, index) => (
        <Text key={name}>
          {index > 0 && ' | '}
          <Text bold={name === tab} dimColor={name !== tab}>
            {name}
          </Text>
        </Text>
      ))}
      {`  ${footerText(tab, state, keys)}`}
      {notice !== undefined && `  ${notice}`}
    </Text>
  );
}

/** Rewrites raw stdin for the session: no switch-key bytes, no mouse reports. */
function forwardedText(chunk: string, switchBytes: readonly string[]): string {
  return withoutMouseReports(switchBytes.reduce((text, bytes) => text.replaceAll(bytes, ''), chunk));
}

/**
 * The tasks tab (App) and the control tab (the session's screen) over a one-row tab bar. While the control tab shows
 * and the session runs, raw stdin goes to the session: Ink's parsed keys lose bracketed paste and escape forms.
 */
export function TuiTabs({ session, keyBindings, children }: TuiTabsProps): ReactElement {
  const { exit } = useApp();
  const { stdin } = useStdin();
  const { rows } = useWindowSize();
  const [tab, setTab] = useState<TuiTab>('tasks');
  const subscribe = useCallback((listener: () => void) => session.subscribe(listener), [session]);
  useSyncExternalStore(subscribe, () => session.version);
  const { state } = session;
  const forwarding = tab === 'control' && state.kind === 'running';
  const switchBytes = useMemo(() => switchKeyBytes(keyBindings), [keyBindings]);

  const handlers = useMemo(
    () =>
      CONTROL_TAB_KEYS.handlers({
        switchTab: () => {
          setTab(current => (current === 'tasks' ? 'control' : 'tasks'));
        },
        restart: () => {
          session.restart();
        },
      }),
    [session]
  );

  useTerminalInput(
    {
      onKey: (input, key) => {
        const outcome = tabKeyOutcome({ input, key, tab, state: session.state, keys: keyBindings });

        if (outcome.kind === 'switch') {
          void handlers['switch-tab']();
        } else if (outcome.kind === 'restart') {
          void handlers['control-restart']();
        } else if (outcome.kind === 'quit') {
          exit();
        }
      },
    },
    { isActive: true }
  );

  useEffect(() => {
    if (!forwarding) {
      return undefined;
    }

    return StdinReadTap.subscribe(stdin, chunk => {
      const text = forwardedText(chunk, switchBytes);
      if (text !== '') {
        session.write(text);
      }
    });
  }, [stdin, forwarding, session, switchBytes]);

  return (
    <Box flexDirection="column" height={rows}>
      <Box display={tab === 'tasks' ? 'flex' : 'none'} flexDirection="column">
        <TerminalInputEnabledContext value={tab === 'tasks'}>{children}</TerminalInputEnabledContext>
      </Box>
      {tab === 'control' && <ControlPane session={session} />}
      <Box height={TAB_BAR_ROWS}>
        <TabBar tab={tab} state={state} keys={keyBindings} />
      </Box>
    </Box>
  );
}
