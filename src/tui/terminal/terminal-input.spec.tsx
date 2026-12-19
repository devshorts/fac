import { type Key, Text } from 'ink';
import { render } from 'ink-testing-library';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { MouseEvent } from './mouse-events.js';

import { TerminalInputEnabledContext, useTerminalInput } from './terminal-input.js';

interface Recorded {
  readonly keys: string[];
  readonly mouse: MouseEvent[];
}

function Probe({ recorded, withMouse, isActive }: { recorded: Recorded; withMouse: boolean; isActive: boolean }) {
  useTerminalInput(
    {
      onKey: (input: string, _key: Key) => void recorded.keys.push(input),
      onMouse: withMouse ? event => void recorded.mouse.push(event) : undefined,
    },
    { isActive }
  );

  return <Text>probe</Text>;
}

const instances: ReturnType<typeof render>[] = [];

function mount(options: { withMouse: boolean; isActive?: boolean; enabled?: boolean }): {
  recorded: Recorded;
  stdin: { write(data: string): void };
} {
  const recorded: Recorded = { keys: [], mouse: [] };

  const instance = render(
    <TerminalInputEnabledContext value={options.enabled ?? true}>
      <Probe recorded={recorded} withMouse={options.withMouse} isActive={options.isActive ?? true} />
    </TerminalInputEnabledContext>
  );

  instances.push(instance);

  return { recorded, stdin: instance.stdin };
}

function settle(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 30));
}

afterEach(() => {
  instances.splice(0).forEach(instance => {
    instance.unmount();
  });
});

describe('useTerminalInput', () => {
  it('sends mouse reports to onMouse and keys to onKey', async () => {
    const { recorded, stdin } = mount({ withMouse: true });
    await settle();

    stdin.write('\u001B[<0;5;3M');
    await settle();
    stdin.write('a');
    await settle();

    expect(recorded.mouse).toEqual([{ kind: 'press', button: 'left', x: 4, y: 2 }]);
    expect(recorded.keys).toEqual(['a']);
  });

  it('drops mouse reports when there is no onMouse', async () => {
    const { recorded, stdin } = mount({ withMouse: false });
    await settle();

    stdin.write('\u001B[<64;5;5M');
    await settle();

    expect(recorded.mouse).toEqual([]);
    expect(recorded.keys).toEqual([]);
  });

  it('ignores input while inactive', async () => {
    const { recorded, stdin } = mount({ withMouse: true, isActive: false });
    await settle();

    stdin.write('\u001B[<0;5;3M');
    await settle();
    stdin.write('a');
    await settle();

    expect(recorded).toEqual({ keys: [], mouse: [] });
  });

  it('ignores input while the enclosing context disables it', async () => {
    const { recorded, stdin } = mount({ withMouse: true, enabled: false });
    await settle();

    stdin.write('\u001B[<0;5;3M');
    await settle();
    stdin.write('a');
    await settle();

    expect(recorded).toEqual({ keys: [], mouse: [] });
  });

  it('is the only module under src/tui that imports useInput from ink', () => {
    const tuiDir = path.dirname(path.dirname(new URL(import.meta.url).pathname));

    const importers = fs
      .readdirSync(tuiDir, { recursive: true, encoding: 'utf8' })
      .filter(name => /\.tsx?$/.test(name) && !/\.spec\.tsx?$/.test(name))
      .filter(name =>
        /import\s*\{[^}]*\buseInput\b[^}]*\}\s*from\s*'ink'/.test(fs.readFileSync(path.join(tuiDir, name), 'utf8'))
      );

    expect(importers).toEqual([path.join('terminal', 'terminal-input.ts')]);
  });
});
