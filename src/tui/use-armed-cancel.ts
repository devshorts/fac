import { useCallback, useEffect, useRef, useState } from 'react';

import type { ScheduledTimer, TimerScheduler } from '../env/timer-scheduler.js';

import { type ArmedCancel, CANCEL_ARM_MS } from './cancel-confirm.js';

export interface ArmedCancelOptions {
  readonly timers: TimerScheduler;
  readonly notify: (text: string) => void;
}

export interface ArmedCancelControl {
  /** Set between the notice and the second cancel press. */
  readonly armed: ArmedCancel | undefined;
  /** Reads the notice, shows it and arms the cancel for CANCEL_ARM_MS; does nothing more once aborted or replaced. */
  readonly arm: (next: ArmedCancel, readNotice: () => Promise<string>) => Promise<void>;
  readonly disarm: () => void;
  /** Drops a cancel that is armed or still reading its notice and says so; false when there is none. */
  readonly abort: () => boolean;
}

/** Owns the confirm step of the cancel key, from the first press until it is confirmed, aborted or timed out. */
export function useArmedCancel({ timers, notify }: ArmedCancelOptions): ArmedCancelControl {
  const [armed, setArmed] = useState<ArmedCancel | undefined>();
  // A ref, because arm() resumes after its notice arrives and must see an abort from a later render.
  const checking = useRef<ArmedCancel | undefined>(undefined);
  const timer = useRef<ScheduledTimer | undefined>(undefined);

  const stopWaiting = useCallback(() => {
    checking.current = undefined;
    timer.current?.cancel();
    timer.current = undefined;
  }, []);

  useEffect(() => stopWaiting, [stopWaiting]);

  const disarm = () => {
    stopWaiting();
    setArmed(undefined);
  };

  const expire = () => {
    disarm();
    notify('');
  };

  const arm = async (next: ArmedCancel, readNotice: () => Promise<string>) => {
    disarm();
    checking.current = next;
    try {
      const notice = await readNotice();
      if (checking.current !== next) {
        return;
      }

      setArmed(next);
      notify(notice);
      timer.current = timers.schedule(CANCEL_ARM_MS, expire);
    } finally {
      if (checking.current === next) {
        checking.current = undefined;
      }
    }
  };

  const abort = () => {
    const target = checking.current ?? armed;
    if (target === undefined) {
      return false;
    }

    disarm();
    notify(`Cancel of ${target.taskId} aborted.`);

    return true;
  };

  return { armed, arm, disarm, abort };
}
