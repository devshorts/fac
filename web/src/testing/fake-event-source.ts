import type { TaskEventStream } from '../use-task-events.js';

type Listener = (event: MessageEvent<string>) => void;

/** A TaskEventStream the test drives: fire() delivers an SSE message, open() and fail() the connection events. */
export class FakeEventSource implements TaskEventStream {
  closed = false;
  readonly urls: string[] = [];
  private readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  close(): void {
    this.closed = true;
  }

  readonly factory = (url: string): TaskEventStream => {
    this.urls.push(url);

    return this;
  };

  fail(): void {
    this.fire('error', '');
  }

  fire(type: string, data: string): void {
    this.listeners.get(type)?.forEach(listener => {
      listener(new MessageEvent(type, { data }));
    });
  }

  open(): void {
    this.fire('open', '');
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
}
