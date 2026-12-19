import { useLayoutEffect, useRef, useState } from 'react';

import type { TaskView } from '../../engine/engine-contracts.js';

import {
  carriedPanel,
  gateIdentity,
  gateKey,
  type GatePanelFocus,
  type GatePanelState,
  type GateTarget,
  initialGatePanel,
  keepsHighlighted,
  type KeptPanel,
  lapsedPanels,
  sameGate,
} from './gate-panel-state.js';

/** The gate panel's state for each task, and which gate has the keys. */
export interface GatePanels {
  /** The state as drawn, for rendering: carried over when the gate is rewritten at the same stage. */
  of(target: GateTarget): GatePanelState;
  /** The state after every key so far, also those of this stdin read; for key handlers, never during render. */
  latest(target: GateTarget): GatePanelState;
  /** Applies `change` to the latest state and returns the result. */
  update(target: GateTarget, change: (state: GatePanelState) => GatePanelState): GatePanelState;
  /** Forgets the task's picks, text and highlight. */
  drop(taskId: string): void;
  /** What has the keys in the selected gate, as drawn; 'none' unless it took them. */
  readonly focus: GatePanelFocus;
  /** `focus` after every key so far, also those of this stdin read; for key handlers, never during render. */
  latestFocus(): GatePanelFocus;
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

interface Holder {
  readonly target: GateTarget;
  readonly focus: 'options' | 'typing';
}

/** The kept state, carried over when the gate asks something else; the initial state when nothing is kept. */
function stateOf(panels: Panels, { taskId, gate }: GateTarget): GatePanelState {
  const kept = panels.get(taskId);
  if (kept === undefined) {
    return initialGatePanel(gate);
  }

  return gateKey(kept.gate) === gateKey(gate) ? kept.state : carriedPanel(kept, gate);
}

function without(panels: Panels, taskIds: readonly string[]): Panels {
  return new Map([...panels].filter(([taskId]) => !taskIds.includes(taskId)));
}

/** The holder on the selected gate: itself, moved to a rewrite that keeps its highlighted question, or undefined. */
function settledHolder(
  holder: Holder | undefined,
  panels: Panels,
  selected: GateTarget | undefined
): Holder | undefined {
  if (selected === undefined || holder?.target.taskId !== selected.taskId) {
    return undefined;
  }
  if (sameGate(gateIdentity(holder.target), gateIdentity(selected))) {
    return holder;
  }

  const held = { gate: holder.target.gate, state: stateOf(panels, holder.target) };

  return keepsHighlighted(held, selected.gate) ? { ...holder, target: selected } : undefined;
}

/** `panels` without lapsed ones and with the selected task's moved to its gate; the same map when nothing changed. */
function settledPanels(panels: Panels, { selected, tasks }: GatePanelsRequest, holder: Holder | undefined): Panels {
  const lapsed = lapsedPanels(panels, { tasks, selected });
  const current = lapsed.length === 0 ? panels : without(panels, lapsed);
  if (selected === undefined) {
    return current;
  }

  const { taskId, gate } = selected;
  // A gate that has the keys but no kept panel still has a highlight, on its first option, to carry over.
  const heldGate = holder?.target.taskId === taskId ? holder.target.gate : undefined;

  const from =
    current.get(taskId) ?? (heldGate === undefined ? undefined : { gate: heldGate, state: initialGatePanel(heldGate) });

  if (from?.gate.stage !== gate.stage || gateKey(from.gate) === gateKey(gate)) {
    return current;
  }

  return new Map(current).set(taskId, { gate, state: carriedPanel(from, gate) });
}

export function useGatePanels(request: GatePanelsRequest): GatePanels {
  const [storedPanels, setPanels] = useState<Panels>(new Map());
  const [storedHolder, setHolder] = useState<Holder | undefined>();

  const holder = settledHolder(storedHolder, storedPanels, request.selected);
  const panels = settledPanels(storedPanels, request, storedHolder);

  // Ink runs all keys of one stdin read before the next render, so each key must build on the previous one's result.
  const latestPanels = useRef(panels);
  const latestHolder = useRef(holder);

  // Stored, not only derived, so that questions that left the screen bring back neither the keys nor their picks.
  if (holder !== storedHolder) {
    setHolder(holder);
  }
  if (panels !== storedPanels) {
    setPanels(panels);
  }

  useLayoutEffect(() => {
    latestPanels.current = panels;
  }, [panels]);

  // Without dependencies: a holder settled away during render leaves `holder` unchanged across commits.
  useLayoutEffect(() => {
    latestHolder.current = holder;
  });

  const replace = (next: Panels) => {
    latestPanels.current = next;
    setPanels(next);
  };

  const hold = (next: Holder | undefined) => {
    latestHolder.current = next;
    setHolder(next);
  };

  return {
    of: target => stateOf(panels, target),
    latest: target => stateOf(latestPanels.current, target),
    update: (target, change) => {
      const state = change(stateOf(latestPanels.current, target));
      replace(new Map(latestPanels.current).set(target.taskId, { gate: target.gate, state }));

      return state;
    },
    drop: taskId => {
      replace(without(latestPanels.current, [taskId]));
    },
    focus: holder?.focus ?? 'none',
    latestFocus: () => settledHolder(latestHolder.current, latestPanels.current, request.selected)?.focus ?? 'none',
    focusOn: (target, focus) => {
      hold({ target, focus });
    },
    leave: () => {
      hold(undefined);
    },
  };
}
