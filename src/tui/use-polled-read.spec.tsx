import { Text } from 'ink';
import { render } from 'ink-testing-library';
import { describe, expect, it, onTestFinished } from 'vitest';

import { usePolledRead } from './use-polled-read.js';

interface CountingSource {
  readonly read: () => number;
  readonly reads: () => number;
}

/** A source whose reads give start + 1, start + 2, ... */
function countingSource(start = 0): CountingSource {
  let reads = 0;

  return {
    read: () => {
      reads += 1;

      return start + reads;
    },
    reads: () => reads,
  };
}

/** The hook in a component of its own, with every value it returned. */
class HookFixture {
  readonly values: number[] = [];
  private readonly instance: ReturnType<typeof render>;

  constructor(read: () => number, tick: number) {
    this.instance = render(<Probe read={read} tick={tick} values={this.values} />);

    onTestFinished(() => {
      this.instance.unmount();
    });
  }

  show(read: () => number, tick: number): void {
    this.instance.rerender(<Probe read={read} tick={tick} values={this.values} />);
  }
}

function Probe({ read, tick, values }: { read: () => number; tick: number; values: number[] }) {
  values.push(usePolledRead(read, tick));

  return <Text>probe</Text>;
}

describe('usePolledRead', () => {
  it('reads once on the first render', () => {
    const source = countingSource();

    const hook = new HookFixture(source.read, 0);

    expect(source.reads()).toBe(1);
    expect(hook.values.at(-1)).toBe(1);
  });

  it('keeps the value while neither the tick nor the read changes', () => {
    const source = countingSource();
    const hook = new HookFixture(source.read, 0);

    hook.show(source.read, 0);

    expect(source.reads()).toBe(1);
    expect(hook.values.at(-1)).toBe(1);
  });

  it('returns the fresh value in the render that sees a new tick, with one read', () => {
    const source = countingSource();
    const hook = new HookFixture(source.read, 0);
    const before = hook.values.length;

    hook.show(source.read, 1);

    expect(source.reads()).toBe(2);
    expect(hook.values.slice(before)).not.toContain(1);
    expect(hook.values.at(-1)).toBe(2);
  });

  it('reads once from a new read', () => {
    const first = countingSource();
    const hook = new HookFixture(first.read, 0);
    const second = countingSource(10);

    hook.show(second.read, 0);

    expect(first.reads()).toBe(1);
    expect(second.reads()).toBe(1);
    expect(hook.values.at(-1)).toBe(11);
  });
});
