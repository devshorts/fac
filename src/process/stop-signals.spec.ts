import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';

import { onStopSignal } from './stop-signals.js';

describe('onStopSignal', () => {
  it.each(['SIGINT', 'SIGTERM'] as const)('calls stop once on %s and removes both listeners', signal => {
    const source = new EventEmitter();
    let stops = 0;
    onStopSignal(() => (stops += 1), source);

    source.emit(signal);
    source.emit(signal);

    expect(stops).toBe(1);
    expect(source.listenerCount('SIGINT')).toBe(0);
    expect(source.listenerCount('SIGTERM')).toBe(0);
  });

  it('removes both listeners when unregistered before any signal', () => {
    const source = new EventEmitter();
    let stops = 0;
    const off = onStopSignal(() => (stops += 1), source);

    off();
    source.emit('SIGINT');

    expect(stops).toBe(0);
    expect(source.listenerCount('SIGINT')).toBe(0);
    expect(source.listenerCount('SIGTERM')).toBe(0);
  });
});
