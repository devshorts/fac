import type { RunChannel, RunControl } from '../runner.js';

/** RunChannel whose messages and control signals are queued by the test. */
export class ScriptedChannel implements RunChannel {
  readonly messages: string[] = [];
  /** How often the runner has read control(). */
  polls = 0;
  private readonly controls: RunControl[] = [];

  control(): RunControl {
    this.polls += 1;

    return this.controls.shift() ?? 'continue';
  }

  queueControl(control: RunControl): void {
    this.controls.push(control);
  }

  queueMessage(text: string): void {
    this.messages.push(text);
  }

  takeMessages(): string[] {
    return this.messages.splice(0);
  }
}
