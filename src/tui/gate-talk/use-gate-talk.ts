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
  focus(taskId: string): void;
  /** Keeps the scroll. */
  leave(): void;
  scrollTo(scroll: number): void;
}

type TalkFocus = Pick<GateTalk, 'active' | 'scroll'>;

interface HeldTalk extends TalkFocus {
  readonly taskId: string;
}

const UNTOUCHED: TalkFocus = { active: false, scroll: FOLLOW };

/**
 * Who has the message input under the gate questions. `gate` is set while the selected task waits at a gate and its
 * detail pane shows; another task, or undefined, ends the focus and the scroll.
 */
export function useGateTalk(gate: TalkGate | undefined): GateTalk {
  const [stored, setStored] = useState<HeldTalk | undefined>();

  const lapsed = stored !== undefined && stored.taskId !== gate?.taskId;

  if (lapsed) {
    setStored(undefined);
  }

  const { active, scroll } = lapsed || stored === undefined ? UNTOUCHED : stored;

  const change = (taskId: string, changes: Partial<TalkFocus>) => {
    setStored(current => ({ ...(current?.taskId === taskId ? current : UNTOUCHED), ...changes, taskId }));
  };

  return {
    taskId: gate !== undefined && (gate.canTalk || active) ? gate.taskId : undefined,
    active,
    scroll,
    focus: taskId => {
      change(taskId, { active: true });
    },
    leave: () => {
      setStored(current => (current === undefined ? undefined : { ...current, active: false }));
    },
    scrollTo: next => {
      if (gate !== undefined) {
        change(gate.taskId, { scroll: next });
      }
    },
  };
}
