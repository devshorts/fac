import { useCallback, useEffect, useRef, useState } from 'react';

import type { StatusReporter } from '../key-feature.js';
import type { LayoutAgent, LayoutAskOutcome } from '../layout/agent/layout-agent.js';

import { errorMessage } from '../../engine/errors.js';
import { outcomeStatus } from './layout-request-text.js';

export type LayoutRequester = Pick<LayoutAgent, 'ask' | 'stop'>;

export interface LayoutRequestOptions {
  readonly agent: LayoutRequester;
  /** The key that opens the new-task form; undefined when unbound. */
  readonly newTaskKey: string | undefined;
  readonly report: StatusReporter;
  /** Shows the saved layout at once. */
  readonly refresh: () => void;
}

export interface LayoutRequestControl {
  readonly working: boolean;
  /** `request` is not blank. Drops the task offer and starts the agent; the outcome goes to `report`. */
  readonly send: (request: string, undoKey: string | undefined) => void;
  /** Stops the running request and says so. */
  readonly stop: () => void;
  /** The title offered by the last declined request; undefined from the second call on. */
  readonly takeTaskTitle: () => string | undefined;
}

/** Owns the running layout request and the task its answer offers. Unmounting stops the request. */
export function useLayoutRequest({ agent, newTaskKey, report, refresh }: LayoutRequestOptions): LayoutRequestControl {
  const [working, setWorking] = useState(false);
  // Refs, because the answer arrives after later renders and must see a stop from one of them.
  const running = useRef<symbol | undefined>(undefined);
  const offeredTitle = useRef<string | undefined>(undefined);

  const abandon = useCallback(() => {
    running.current = undefined;
    void agent.stop();
  }, [agent]);

  useEffect(() => abandon, [abandon]);

  const showOutcome = (outcome: LayoutAskOutcome, undoKey: string | undefined) => {
    if (outcome.kind === 'declined') {
      offeredTitle.current = outcome.taskTitle;
    }
    if (outcome.kind === 'changed') {
      refresh();
    }
    const { text, error } = outcomeStatus(outcome, { undoKey, newTaskKey });
    (error ? report.notifyError : report.notify)(text);
  };

  const send = (request: string, undoKey: string | undefined) => {
    const sent = Symbol('layout request');
    running.current = sent;
    offeredTitle.current = undefined;
    setWorking(true);
    report.notify('');

    /** Ignores the end of a request that was stopped. */
    const settled = (showEnd: () => void) => {
      if (running.current !== sent) {
        return;
      }
      running.current = undefined;
      setWorking(false);
      showEnd();
    };

    agent.ask(request).then(
      outcome => {
        settled(() => {
          showOutcome(outcome, undoKey);
        });
      },
      (error: unknown) => {
        settled(() => {
          report.notifyError(errorMessage(error));
        });
      }
    );
  };

  const stop = () => {
    abandon();
    setWorking(false);
    report.notify('Layout request stopped.');
  };

  const takeTaskTitle = () => {
    const title = offeredTitle.current;
    offeredTitle.current = undefined;

    return title;
  };

  return { working, send, stop, takeTaskTitle };
}
