import type { TaskEventStream } from '../use-task-events.js';

type Listener = (event: MessageEvent<string>) => void;

/** A TaskEventStream the test drives: fire() delivers an SSE message, open() and fail() the connection events. */
export class FakeEventSource implements TaskEventStream {
  readonly urls: string[] = [];
  closed = false;
  private readonly listeners = new Map<string, Set<Listener>>();

  readonly factory = (url: string): TaskEventStream => {
    this.urls.push(url);
    return this;
  };

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.closed = true;
  }

  fire(type: string, data: string): void {
    this.listeners.get(type)?.forEach((listener) => listener(new MessageEvent(type, { data })));
  }

  open(): void {
    this.fire('open', '');
  }

  fail(): void {
    this.fire('error', '');
  }
}
