import { Text } from 'ink';
import { render } from 'ink-testing-library';
import { describe, expect, it, onTestFinished } from 'vitest';

import { FOLLOW } from '../task-view/task-view-state.js';
import { type GateTalk, type TalkGate, useGateTalk } from './use-gate-talk.js';

const GATE: TalkGate = { taskId: 'T-001', canTalk: true };

/** The hook in a component of its own. */
class HookFixture {
  private readonly instance: ReturnType<typeof render>;
  private readonly values: GateTalk[] = [];

  constructor(gate: TalkGate | undefined) {
    this.instance = render(<Probe gate={gate} reloaded={false} values={this.values} />);

    onTestFinished(() => {
      this.instance.unmount();
    });
  }

  async act(change: (talk: GateTalk) => void): Promise<void> {
    change(this.talk());
    await settled();
  }

  /** How many times the hook rendered so far. */
  renders(): number {
    return this.values.length;
  }

  /** Renders with `gate`; `reloaded` says that this render shows a reload. */
  async show(gate: TalkGate | undefined, reloaded = false): Promise<void> {
    this.instance.rerender(<Probe gate={gate} reloaded={reloaded} values={this.values} />);
    await settled();
  }

  /** What the hook returned after the first `count` renders. */
  since(count: number): GateTalk[] {
    return this.values.slice(count);
  }

  /** What the hook returned last. */
  talk(): GateTalk {
    const last = this.values.at(-1);
    if (last === undefined) {
      throw new Error('The hook did not render.');
    }

    return last;
  }
}

interface ProbeProps {
  readonly gate: TalkGate | undefined;
  readonly reloaded: boolean;
  readonly values: GateTalk[];
}

function Probe({ gate, reloaded, values }: ProbeProps) {
  values.push(useGateTalk(gate, { reloaded }));

  return <Text>probe</Text>;
}

/** Event-loop turns enough for a render and its effects. */
const SETTLE_TURNS = 5;

async function settled(): Promise<void> {
  for (let turn = 0; turn < SETTLE_TURNS; turn += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

describe('useGateTalk', () => {
  it('shows the pane of a gate whose agent can hear, with the keys elsewhere', () => {
    expect(new HookFixture(GATE).talk()).toMatchObject({ taskId: 'T-001', active: false, scroll: FOLLOW });
  });

  it.each([undefined, { ...GATE, canTalk: false }])('shows no pane for %j', gate => {
    expect(new HookFixture(gate).talk()).toMatchObject({ taskId: undefined, active: false });
  });

  it('keeps the scroll when the input is left and taken again', async () => {
    const hook = new HookFixture(GATE);

    await hook.act(talk => {
      talk.focus('T-001');
      talk.scrollTo(7);
    });

    expect(hook.talk()).toMatchObject({ active: true, scroll: 7 });

    await hook.act(talk => {
      talk.leave();
    });

    expect(hook.talk()).toMatchObject({ taskId: 'T-001', active: false, scroll: 7 });

    await hook.act(talk => {
      talk.focus('T-001');
    });

    expect(hook.talk()).toMatchObject({ active: true, scroll: 7 });
  });

  it('scrolls while the keys are elsewhere', async () => {
    const hook = new HookFixture(GATE);

    await hook.act(talk => {
      talk.scrollTo(3);
    });

    expect(hook.talk()).toMatchObject({ active: false, scroll: 3 });
  });

  it.each([
    { name: 'another task', gate: { taskId: 'T-002', canTalk: true } },
    { name: 'no gate', gate: undefined },
  ])('ends focus and scroll for $name, also when the task returns', async ({ gate }) => {
    const hook = new HookFixture(GATE);

    await hook.act(talk => {
      talk.focus('T-001');
      talk.scrollTo(7);
    });

    await hook.show(gate);
    expect(hook.talk()).toMatchObject({ taskId: gate?.taskId, active: false, scroll: FOLLOW });

    await hook.show(GATE);
    expect(hook.talk()).toMatchObject({ taskId: 'T-001', active: false, scroll: FOLLOW });
  });

  it('keeps the pane until the input is left once no agent can hear', async () => {
    const hook = new HookFixture(GATE);

    await hook.act(talk => {
      talk.focus('T-001');
    });

    await hook.show({ ...GATE, canTalk: false });
    expect(hook.talk()).toMatchObject({ taskId: 'T-001', active: true });

    await hook.act(talk => {
      talk.leave();
    });

    expect(hook.talk()).toMatchObject({ taskId: undefined, active: false });
  });
});

describe('useGateTalk after a reload took the gate', () => {
  /** The hook with the input's keys on the gate of T-001. */
  async function typing(): Promise<HookFixture> {
    const hook = new HookFixture(GATE);

    await hook.act(talk => {
      talk.focus('T-001');
    });

    return hook;
  }

  it('is lost in the render of the reload, and stays lost on later renders', async () => {
    const hook = await typing();
    const before = hook.renders();

    await hook.show(undefined, true);

    expect(hook.since(before)[0]).toMatchObject({ lost: 'T-001', active: false, taskId: undefined });

    await hook.show(undefined);
    await hook.show(undefined);

    expect(hook.talk()).toMatchObject({ lost: 'T-001', active: false });
  });

  it('stays lost when the task returns to its gate', async () => {
    const hook = await typing();
    await hook.show(undefined, true);

    await hook.show(GATE);

    expect(hook.talk()).toMatchObject({ lost: 'T-001', active: false, taskId: 'T-001' });
  });

  it('stays lost through a scroll', async () => {
    const hook = await typing();
    await hook.show(undefined, true);
    await hook.show(GATE);

    await hook.act(talk => {
      talk.scrollTo(3);
    });

    expect(hook.talk()).toMatchObject({ lost: 'T-001', scroll: FOLLOW });
  });

  it('is not lost when the gate lapses without a reload', async () => {
    const hook = await typing();

    await hook.show(undefined);

    expect(hook.talk()).toMatchObject({ lost: undefined, active: false });
  });

  it('is not lost when the input did not have the keys', async () => {
    const hook = new HookFixture(GATE);

    await hook.show(undefined, true);

    expect(hook.talk()).toMatchObject({ lost: undefined, active: false });
  });

  it('ends on leave', async () => {
    const hook = await typing();
    await hook.show(undefined, true);

    await hook.act(talk => {
      talk.leave();
    });

    expect(hook.talk()).toMatchObject({ lost: undefined, active: false });
  });

  it('gives way to a focus', async () => {
    const hook = await typing();
    await hook.show(undefined, true);
    await hook.show(GATE);

    await hook.act(talk => {
      talk.focus('T-001');
    });

    expect(hook.talk()).toMatchObject({ lost: undefined, active: true, taskId: 'T-001' });
  });
});
