import { useState } from 'react';

import { FOLLOW } from '../task-view/task-view-state.js';

/** The gate the selected task waits at. */
export interface TalkGate {
  readonly taskId: string;
  /** An agent would hear a message now. */
  readonly canTalk: boolean;
}

export interface GateTalk {
  /** The task whose talk pane shows: an agent can hear it, or its input has the keys. */
  readonly taskId: string | undefined;
  /** The input has the keys. */
  readonly active: boolean;
  /** First visible line of the conversation; starts at FOLLOW, which stays at the end. */
  readonly scroll: number;
  /** The task whose gate a reload took from the input while it had the keys; typed keys drop until leave or focus. */
  readonly lost: string | undefined;
  focus(taskId: string): void;
  /** Keeps the scroll; also ends `lost`. */
  leave(): void;
  scrollTo(scroll: number): void;
}

interface GateTalkOptions {
  /** This render shows a reload. */
  readonly reloaded: boolean;
}

type TalkFocus = Pick<GateTalk, 'active' | 'scroll'>;

type HeldTalk = ({ readonly kind: 'held'; readonly taskId: string } & TalkFocus) | LostTalk;

interface LostTalk {
  readonly kind: 'lost';
  readonly taskId: string;
}

const UNTOUCHED: TalkFocus = { active: false, scroll: FOLLOW };

/** What a lapse of the gate leaves: lost when a reload took the gate from the input with the keys. */
function afterLapse(held: TalkFocus & { readonly taskId: string }, reloaded: boolean): LostTalk | undefined {
  return held.active && reloaded ? { kind: 'lost', taskId: held.taskId } : undefined;
}

/**
 * Who has the message input under the gate questions. `gate` is set while the selected task waits at a gate and its
 * detail pane shows; another task, or undefined, ends the focus and the scroll. When that happens in a render that shows
 * a reload while the input has the keys, the talk is `lost` until leave or focus.
 */
export function useGateTalk(gate: TalkGate | undefined, { reloaded }: GateTalkOptions): GateTalk {
  const [stored, setStored] = useState<HeldTalk | undefined>();

  const lapsed = stored?.kind === 'held' && stored.taskId !== gate?.taskId;
  let lost = stored?.kind === 'lost' ? stored.taskId : undefined;

  if (lapsed) {
    const next = afterLapse(stored, reloaded);
    setStored(next);
    lost = next?.taskId;
  }

  const { active, scroll } = stored?.kind === 'held' && !lapsed ? stored : UNTOUCHED;

  const change = (taskId: string, changes: Partial<TalkFocus>) => {
    setStored(current => ({
      ...(current?.kind === 'held' && current.taskId === taskId ? current : UNTOUCHED),
      ...changes,
      kind: 'held',
      taskId,
    }));
  };

  return {
    taskId: gate !== undefined && (gate.canTalk || active) ? gate.taskId : undefined,
    active,
    scroll,
    lost,
    focus: taskId => {
      change(taskId, { active: true });
    },
    leave: () => {
      setStored(current => (current?.kind === 'held' ? { ...current, active: false } : undefined));
    },
    scrollTo: next => {
      if (gate !== undefined && lost === undefined) {
        change(gate.taskId, { scroll: next });
      }
    },
  };
}
