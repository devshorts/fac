import { render, Text } from 'ink';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';

import { waitForExitOrStop } from './wait-for-exit-or-stop.js';

function renderTrivial(): ReturnType<typeof render> {
  const stdout = Object.assign(new PassThrough(), { columns: 80, rows: 24 });

  return render(<Text>hi</Text>, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: new PassThrough() as unknown as NodeJS.ReadStream,
    patchConsole: false,
    exitOnCtrlC: false,
  });
}

function stopListenerCount(source: EventEmitter): number {
  return source.listenerCount('SIGINT') + source.listenerCount('SIGTERM');
}

describe('waitForExitOrStop', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)('unmounts the instance on %s and removes its listeners', async signal => {
    const source = new EventEmitter();
    const instance = renderTrivial();
    const wait = waitForExitOrStop(instance, source);

    source.emit(signal);

    await expect(wait).resolves.toBeUndefined();
    expect(stopListenerCount(source)).toBe(0);
  });

  it('removes its listeners when the instance exits without a signal', async () => {
    const source = new EventEmitter();
    const instance = renderTrivial();
    const wait = waitForExitOrStop(instance, source);

    expect(stopListenerCount(source)).toBe(2);
    instance.unmount();

    await expect(wait).resolves.toBeUndefined();
    expect(stopListenerCount(source)).toBe(0);
  });
});
