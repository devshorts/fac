import type { Writable } from 'node:stream';

/**
 * Writes to a stream whose reader may go away early, as when fac is piped into `head`. After EPIPE, writes are dropped
 * so the command can finish its work and exit quietly; any other stream error is thrown.
 */
export class ClosableOutput {
  get isClosed(): boolean {
    return this.closed;
  }

  private closed = false;

  constructor(private readonly stream: Writable) {
    stream.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') {
        throw error;
      }
      this.closed = true;
    });
  }

  write(text: string): void {
    if (!this.closed) {
      this.stream.write(text);
    }
  }
}
