import { useLayoutEffect, useRef, useState } from 'react';

import type { TaskView } from '../../engine/engine-contracts.js';

import {
  type GateIdentity,
  gateIdentity,
  gateKey,
  type GatePanelFocus,
  type GatePanelState,
  type GateTarget,
  initialGatePanel,
  type KeptPanel,
  lapsedPanels,
  sameGate,
} from './gate-panel-state.js';

/** The gate panel's state for each task, and which gate has the keys. */
export interface GatePanels {
  /** The state as drawn, for rendering: kept while the gate asks the same questions, else its initial state. */
  of(target: GateTarget): GatePanelState;
  /** The state after every key so far, also those of this stdin read; for key handlers, never during render. */
  latest(target: GateTarget): GatePanelState;
  /** Applies `change` to the latest state and returns the result. */
  update(target: GateTarget, change: (state: GatePanelState) => GatePanelState): GatePanelState;
  /** Forgets the task's picks, text and highlight. */
  drop(taskId: string): void;
  /** What has the keys in the selected gate; 'none' unless it took them. */
  readonly focus: GatePanelFocus;
  focusOn(target: GateTarget, focus: 'options' | 'typing'): void;
  leave(): void;
}

export interface GatePanelsRequest {
  /** The valid gate of the task on screen: the one selected on the dashboard, or open in the task view. */
  readonly selected: GateTarget | undefined;
  /** Every listed task, not only the visible rows. */
  readonly tasks: readonly TaskView[];
}

type Panels = ReadonlyMap<string, KeptPanel>;

interface Holder extends GateIdentity {
  readonly focus: 'options' | 'typing';
}

function stateOf(panels: Panels, { taskId, gate }: GateTarget): GatePanelState {
  const kept = panels.get(taskId);

  return kept?.gateKey === gateKey(gate) ? kept.state : initialGatePanel(gate);
}

function without(panels: Panels, taskIds: readonly string[]): Panels {
  return new Map([...panels].filter(([taskId]) => !taskIds.includes(taskId)));
}

export function useGatePanels({ selected, tasks }: GatePanelsRequest): GatePanels {
  const [panels, setPanels] = useState<Panels>(new Map());
  // Ink runs all keys of one stdin read before the next render, so each key must build on the previous one's result.
  const latestPanels = useRef(panels);
  const [holder, setHolder] = useState<Holder | undefined>();

  const focused = sameGate(holder, selected === undefined ? undefined : gateIdentity(selected));

  // Forget a gate that left the screen, so the same questions do not take the keys when they return.
  if (holder !== undefined && !focused) {
    setHolder(undefined);
  }

  const lapsed = lapsedPanels(panels, { tasks, selected });

  if (lapsed.length > 0) {
    setPanels(without(panels, lapsed));
  }

  useLayoutEffect(() => {
    latestPanels.current = panels;
  }, [panels]);

  const replace = (next: Panels) => {
    latestPanels.current = next;
    setPanels(next);
  };

  return {
    of: target => stateOf(panels, target),
    latest: target => stateOf(latestPanels.current, target),
    update: (target, change) => {
      const state = change(stateOf(latestPanels.current, target));
      replace(new Map(latestPanels.current).set(target.taskId, { gateKey: gateKey(target.gate), state }));

      return state;
    },
    drop: taskId => {
      replace(without(latestPanels.current, [taskId]));
    },
    focus: holder !== undefined && focused ? holder.focus : 'none',
    focusOn: (target, focus) => {
      setHolder({ ...gateIdentity(target), focus });
    },
    leave: () => {
      setHolder(undefined);
    },
  };
}
