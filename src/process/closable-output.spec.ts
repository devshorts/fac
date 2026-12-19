import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';

import { ClosableOutput } from './closable-output.js';

function errorWithCode(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`write ${code}`), { code });
}

/** A stream that keeps what it is given. */
function recordingStream(): { stream: Writable; written: string[] } {
  const written: string[] = [];

  const stream = new Writable({
    decodeStrings: false,
    write: (chunk: string, _encoding, done) => {
      written.push(chunk);
      done();
    },
  });

  return { stream, written };
}

describe('ClosableOutput', () => {
  it('drops what is written after the reader went away', () => {
    const { stream, written } = recordingStream();
    const output = new ClosableOutput(stream);

    output.write('kept');
    stream.emit('error', errorWithCode('EPIPE'));
    output.write('dropped');

    expect(written).toEqual(['kept']);
    expect(output.isClosed).toBe(true);
  });

  it('throws any other write error', () => {
    const { stream } = recordingStream();
    const output = new ClosableOutput(stream);
    const error = errorWithCode('ENOSPC');

    expect(() => stream.emit('error', error)).toThrow(error);
    expect(output.isClosed).toBe(false);
  });
});
