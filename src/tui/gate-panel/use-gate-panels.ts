import { useState } from 'react';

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
  /** The kept state while the gate asks the same questions, else its initial state. */
  of(target: GateTarget): GatePanelState;
  /** `change` gets the latest state, so several keys of one stdin read add up. */
  update(target: GateTarget, change: (state: GatePanelState) => GatePanelState): void;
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

  return {
    of: target => stateOf(panels, target),
    update: (target, change) => {
      setPanels(current =>
        new Map(current).set(target.taskId, {
          gateKey: gateKey(target.gate),
          state: change(stateOf(current, target)),
        })
      );
    },
    drop: taskId => {
      setPanels(current => without(current, [taskId]));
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
