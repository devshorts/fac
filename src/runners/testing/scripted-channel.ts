import type { RunChannel, RunControl } from '../runner.js';

/** RunChannel whose messages and control signals are queued by the test. */
export class ScriptedChannel implements RunChannel {
  readonly messages: string[] = [];
  private readonly controls: RunControl[] = [];

  queueMessage(text: string): void {
    this.messages.push(text);
  }

  queueControl(control: RunControl): void {
    this.controls.push(control);
  }

  takeMessages(): string[] {
    return this.messages.splice(0);
  }

  control(): RunControl {
    return this.controls.shift() ?? 'continue';
  }
}
