import { useState } from 'react';

import {
  type GateIdentity,
  gateIdentity,
  gateKey,
  type GatePanelState,
  type GateTarget,
  initialGatePanel,
  sameGate,
} from './gate-panel-state.js';

/** The gate panel's state for each task, and which gate has the keys. */
export interface GatePanels {
  /** The kept state while the gate asks the same questions, else its initial state. */
  of(target: GateTarget): GatePanelState;
  set(target: GateTarget, state: GatePanelState): void;
  /** `selected` is the gate that took the focus. */
  readonly focused: boolean;
  focus(target: GateTarget): void;
  leave(): void;
}

interface KeptPanel {
  readonly gateKey: string;
  readonly state: GatePanelState;
}

/** `selected`: the selected task's valid gate on the dashboard. */
export function useGatePanels(selected: GateTarget | undefined): GatePanels {
  const [panels, setPanels] = useState<ReadonlyMap<string, KeptPanel>>(new Map());
  const [holder, setHolder] = useState<GateIdentity | undefined>();

  const focused = sameGate(holder, selected === undefined ? undefined : gateIdentity(selected));

  // Forget a gate that left the screen, so the same questions do not take the keys when they return.
  if (holder !== undefined && !focused) {
    setHolder(undefined);
  }

  return {
    of: target => {
      const kept = panels.get(target.taskId);

      return kept?.gateKey === gateKey(target.gate) ? kept.state : initialGatePanel(target.gate);
    },
    set: (target, state) => {
      setPanels(current => new Map(current).set(target.taskId, { gateKey: gateKey(target.gate), state }));
    },
    focused,
    focus: target => {
      setHolder(gateIdentity(target));
    },
    leave: () => {
      setHolder(undefined);
    },
  };
}
