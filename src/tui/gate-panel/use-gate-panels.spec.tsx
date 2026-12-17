import { Text } from 'ink';
import { render } from 'ink-testing-library';
import { describe, expect, it, onTestFinished } from 'vitest';

import type { GateQuestions } from '../../tasks/gate-questions.js';

import { GateFixture } from '../../testing/gate-fixture.js';
import { atGate } from '../../testing/gate-screen.js';
import { type GatePanelState, type GateTarget, pickHighlighted } from './gate-panel-state.js';
import { type GatePanels, useGatePanels } from './use-gate-panels.js';

const GATE = GateFixture.validGate('plan');
const STORE_ONLY: GateQuestions = { ...GATE, questions: GATE.questions.slice(0, 1) };
const FORMATS_ONLY: GateQuestions = { ...GATE, questions: GATE.questions.slice(1) };
const REVERSED: GateQuestions = { ...GATE, questions: GATE.questions.toReversed() };
/** One render for the new props, and at most two more to store what they change. */
const MAX_CALLS_PER_SHOW = 3;

/** The hook in a component of its own, with T-001 selected at a gate. */
class HookFixture {
  private readonly instance: ReturnType<typeof render>;
  private readonly values: GatePanels[] = [];

  constructor(private gate: GateQuestions) {
    this.instance = render(<Probe gate={gate} values={this.values} />);

    onTestFinished(() => {
      this.instance.unmount();
    });
  }

  async act(change: (panels: GatePanels, target: GateTarget) => void): Promise<void> {
    change(this.panels(), targetOf(this.gate));
    await settled();
  }

  /** What the hook returned last. */
  panels(): GatePanels {
    const last = this.values.at(-1);
    if (last === undefined) {
      throw new Error('The hook did not render.');
    }

    return last;
  }

  /** The indices of the picked options, for each question. */
  picked(): (readonly number[])[] {
    return this.state().picks.map(({ options }) => options);
  }

  /** Rewrites the gate and returns how often the hook ran for it. */
  async show(gate: GateQuestions): Promise<number> {
    const before = this.values.length;
    this.gate = gate;
    this.instance.rerender(<Probe gate={gate} values={this.values} />);
    await settled();

    return this.values.length - before;
  }

  /** The state as drawn for the gate on screen. */
  state(): GatePanelState {
    return this.panels().of(targetOf(this.gate));
  }
}

function targetOf(gate: GateQuestions): GateTarget {
  return { taskId: 'T-001', gate };
}

function Probe({ gate, values }: { gate: GateQuestions; values: GatePanels[] }) {
  values.push(useGatePanels({ selected: targetOf(gate), tasks: [atGate('T-001', gate)] }));

  return <Text>probe</Text>;
}

/** Event-loop turns enough for a render and its effects. */
const SETTLE_TURNS = 5;

async function settled(): Promise<void> {
  for (let turn = 0; turn < SETTLE_TURNS; turn += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

/** The state with the first option of every question picked. */
function pickFirstOptions(state: GatePanelState): GatePanelState {
  return GATE.questions.reduce(
    (picked, _, question) => pickHighlighted(GATE, { ...picked, highlight: { question, option: 0 } }),
    state
  );
}

describe('useGatePanels', () => {
  it('does not bring back picks after A, B, A', async () => {
    const hook = new HookFixture(GATE);

    await hook.act((panels, target) => {
      panels.update(target, pickFirstOptions);
    });

    expect(hook.picked()).toEqual([[0], [0]]);

    expect(await hook.show(STORE_ONLY)).toBeLessThanOrEqual(MAX_CALLS_PER_SHOW);
    expect(hook.picked()).toEqual([[0]]);

    expect(await hook.show(GATE)).toBeLessThanOrEqual(MAX_CALLS_PER_SHOW);
    expect(hook.picked()).toEqual([[0], []]);
  });

  it('moves the focus and highlight with the question', async () => {
    const hook = new HookFixture(GATE);

    await hook.act((panels, target) => {
      panels.focusOn(target, 'typing');
    });

    expect(await hook.show(REVERSED)).toBeLessThanOrEqual(MAX_CALLS_PER_SHOW);

    expect(hook.panels().focus).toBe('typing');
    expect(hook.state().highlight).toEqual({ question: 1, option: 0 });
  });

  it('gives the keys back when the highlighted question is gone', async () => {
    const hook = new HookFixture(GATE);

    await hook.act((panels, target) => {
      panels.focusOn(target, 'options');
    });

    await hook.show(FORMATS_ONLY);
    expect(hook.panels().focus).toBe('none');

    await hook.show(GATE);
    expect(hook.panels().focus).toBe('none');
  });
});
