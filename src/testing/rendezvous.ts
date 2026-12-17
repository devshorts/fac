import { systemTimerScheduler } from '../env/timer-scheduler.js';

/** A meeting point that lets nobody pass until every party has arrived, so a test can prove that runs overlap. */
export class Rendezvous {
  private arrived = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly parties: number,
    private readonly timeoutMs: number
  ) {}

  /** Resolves once every party has arrived; rejects when that takes longer than the timeout. */
  arrive(): Promise<void> {
    this.arrived += 1;

    return new Promise((resolve, reject) => {
      const timer = systemTimerScheduler.schedule(this.timeoutMs, () => {
        reject(new Error(`only ${this.arrived} of ${this.parties} parties arrived`));
      });

      this.waiting.push(() => {
        timer.cancel();
        resolve();
      });

      if (this.arrived === this.parties) {
        this.waiting.forEach(pass => {
          pass();
        });
      }
    });
  }
}
