import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { StateLock, type StateLockOptions } from './state-lock.js';

const OWN_PID = 100;
const OTHER_PID = 200;
const FIRST_THREE_WAITS_MS = 5 + 10 + 20;
/** A wait may end up to 1 ms early on performance.now(). */
const CLOCK_SLACK_MS = 1;

/** A lock path in a temp dir that is removed when the test ends; its tasks/ folder does not exist yet. */
class LockFixture {
  private static readonly startedAt = '2026-01-01T00:00:00.000Z';

  readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-state-lock-'));
  readonly path = path.join(this.dir, 'tasks', 'state.lock');
  private suffix = 0;

  constructor() {
    onTestFinished(() => {
      fs.rmSync(this.dir, { recursive: true, force: true });
    });
  }

  files(): string[] {
    return fs.readdirSync(path.dirname(this.path));
  }

  heldBy(pid: number): this {
    fs.mkdirSync(path.dirname(this.path), { recursive: true });
    fs.writeFileSync(this.path, JSON.stringify({ pid, startedAt: LockFixture.startedAt }));

    return this;
  }

  /** A lock of OWN_PID; by default every pid is alive and a wait fails the test. */
  lock(overrides: Partial<StateLockOptions> = {}): StateLock {
    return new StateLock({
      path: this.path,
      pid: OWN_PID,
      isPidAlive: () => true,
      uniqueSuffix: () => {
        this.suffix += 1;

        return String(this.suffix);
      },
      now: () => new Date(LockFixture.startedAt),
      wait: () => {
        throw new Error('unexpected wait');
      },
      ...overrides,
    });
  }

  release(): void {
    fs.rmSync(this.path);
  }
}

describe('StateLock', () => {
  it('creates the missing folder, holds the lock during the action and returns its result', () => {
    const fixture = new LockFixture();

    const result = fixture.lock().run(() => JSON.parse(fs.readFileSync(fixture.path, 'utf8')) as unknown);

    expect(result).toEqual({ pid: OWN_PID, startedAt: '2026-01-01T00:00:00.000Z' });
    expect(fixture.files()).toEqual([]);
  });

  it('doubles its wait from 5 ms up to 100 ms until a live holder releases', () => {
    const fixture = new LockFixture().heldBy(OTHER_PID);
    const waits: number[] = [];

    const wait = (ms: number): void => {
      waits.push(ms);
      if (waits.length === 7) {
        fixture.release();
      }
    };

    expect(fixture.lock({ wait }).run(() => 'ran')).toBe('ran');
    expect(waits).toEqual([5, 10, 20, 40, 80, 100, 100]);
  });

  it('waits on the real clock by default', () => {
    const fixture = new LockFixture().heldBy(OTHER_PID);
    let probes = 0;

    const diesAfterThreeProbes = (): boolean => {
      probes += 1;

      return probes <= 3;
    };

    const startedAt = performance.now();
    const ran = fixture.lock({ isPidAlive: diesAfterThreeProbes, wait: undefined }).run(() => 'ran');

    expect(ran).toBe('ran');
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(FIRST_THREE_WAITS_MS - CLOCK_SLACK_MS);
  });

  it('steals the lock of a dead process', () => {
    const fixture = new LockFixture().heldBy(OTHER_PID);

    expect(fixture.lock({ isPidAlive: () => false }).run(() => 'ran')).toBe('ran');
  });

  it('steals a lock left with its own pid', () => {
    const fixture = new LockFixture().heldBy(OWN_PID);

    expect(fixture.lock().run(() => 'ran')).toBe('ran');
  });

  it('gives up after 30 s and names the file to delete', () => {
    const fixture = new LockFixture().heldBy(OTHER_PID);
    const waits: number[] = [];

    const wait = (ms: number): void => {
      waits.push(ms);
    };

    expect(() => fixture.lock({ wait }).run(() => 'ran')).toThrow(
      new FactoryError(
        `Could not lock ${fixture.path} within 30 s: another fac process holds it. If no fac process runs, delete that file.`
      )
    );

    expect(waits.reduce((total, ms) => total + ms, 0)).toBe(30_000);
    expect(waits.length).toBeLessThan(310);
  });

  it('releases after the action throws', () => {
    const fixture = new LockFixture();
    const lock = fixture.lock();

    expect(() =>
      lock.run(() => {
        throw new Error('boom');
      })
    ).toThrow('boom');

    expect(fixture.files()).toEqual([]);
    expect(lock.run(() => 'ran')).toBe('ran');
  });

  it('rejects a nested run and still releases', () => {
    const fixture = new LockFixture();
    const lock = fixture.lock();

    expect(() => lock.run(() => lock.run(() => 'inner'))).toThrow('StateLock.run cannot be nested');
    expect(fixture.files()).toEqual([]);
  });
});
