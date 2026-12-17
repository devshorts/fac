import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { type LockContent, LockContentSchema, PidLockFile } from './pid-lock-file.js';

const OWNER = { pid: 100, startedAt: '2026-01-01T00:00:00.000Z' };
const OTHER = { pid: 200, startedAt: '2026-01-01T00:00:01.000Z' };

/** A lock path in a temp dir; removes the dir and restores the spies when the test ends. */
class LockFixture {
  readonly dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-lock-'));
  readonly now = new Date('2026-01-01T00:01:00.000Z');
  readonly path = path.join(this.dir, 'driver.lock');

  constructor() {
    onTestFinished(() => {
      vi.restoreAllMocks();
      fs.rmSync(this.dir, { recursive: true, force: true });
    });
  }

  content(): unknown {
    return JSON.parse(fs.readFileSync(this.path, 'utf8'));
  }

  files(): string[] {
    return fs.readdirSync(this.dir);
  }

  lockFile(isPidAlive: (pid: number) => boolean, uniqueSuffix = () => 'x'): PidLockFile<LockContent> {
    return new PidLockFile({
      path: this.path,
      schema: LockContentSchema,
      isOwnerAlive: owner => isPidAlive(owner.pid),
      uniqueSuffix,
      now: () => this.now,
    });
  }

  write(owner: typeof OWNER): void {
    fs.writeFileSync(this.path, JSON.stringify(owner));
  }

  writeAgedSeconds(content: string, ageSeconds: number): void {
    fs.writeFileSync(this.path, content);
    const mtime = new Date(this.now.getTime() - ageSeconds * 1000);
    fs.utimesSync(this.path, mtime, mtime);
  }
}

describe('PidLockFile', () => {
  it('puts back a lock that a live driver took between the stale check and the steal', () => {
    const f = new LockFixture();
    f.write(OTHER);
    const answers = [false, true];

    const lock = f.lockFile(() => answers.shift() ?? true).acquire(OWNER);

    expect(lock).toBeUndefined();
    expect(f.content()).toEqual(OTHER);
    expect(f.files()).toEqual(['driver.lock']);
  });

  it('never moves aside a lock that was released and taken again before the steal', () => {
    const f = new LockFixture();
    f.write(OTHER);
    const rename = vi.spyOn(fs, 'renameSync');
    const suffixes = ['create', 'next'];

    const retakenBeforeNextTry = (): string => {
      const suffix = suffixes.shift() ?? 'last';
      if (suffix === 'next') {
        f.write(OTHER);
      }

      return suffix;
    };

    const link = fs.linkSync;

    vi.spyOn(fs, 'linkSync').mockImplementationOnce((from, to) => {
      try {
        link(from, to);
      } finally {
        fs.rmSync(f.path);
      }
    });

    expect(f.lockFile(() => true, retakenBeforeNextTry).acquire(OWNER)).toBeUndefined();
    expect(rename).not.toHaveBeenCalled();
    expect(f.content()).toEqual(OTHER);
  });

  it('treats an unparseable lock as held', () => {
    const f = new LockFixture();
    f.writeAgedSeconds('', 0);

    expect(f.lockFile(() => false).isHeldByLiveProcess()).toBe(true);
    expect(f.lockFile(() => false).acquire(OWNER)).toBeUndefined();
  });

  it('creates the lock with its content in place and leaves no temporary file', () => {
    const f = new LockFixture();
    const lock = f.lockFile(() => true).acquire(OWNER);

    expect(lock).toBeDefined();
    expect(f.content()).toEqual(OWNER);
    expect(f.files()).toEqual(['driver.lock']);
  });

  it('leaves no lock behind when the process dies while writing the lock content', () => {
    const f = new LockFixture();

    const crash = (): never => {
      throw new Error('simulated crash');
    };

    vi.spyOn(fs, 'writeSync').mockImplementation(crash);
    vi.spyOn(fs, 'writeFileSync').mockImplementation(crash);

    expect(() => f.lockFile(() => false).acquire(OWNER)).toThrow('simulated crash');
    vi.restoreAllMocks();

    expect(fs.existsSync(f.path)).toBe(false);
    expect(f.lockFile(() => false).acquire(OTHER)).toBeDefined();
  });

  it('treats an unparseable lock older than ten seconds as stale and steals it', () => {
    const f = new LockFixture();
    f.writeAgedSeconds('', 11);

    expect(f.lockFile(() => true).isHeldByLiveProcess()).toBe(false);
    const lock = f.lockFile(() => true).acquire(OWNER);

    expect(lock).toBeDefined();
    expect(f.content()).toEqual(OWNER);
    expect(f.files()).toEqual(['driver.lock']);
  });

  it('treats a partial lock written seconds ago as held', () => {
    const f = new LockFixture();
    f.writeAgedSeconds('{"pid": 2', 5);

    expect(f.lockFile(() => false).isHeldByLiveProcess()).toBe(true);
    expect(f.lockFile(() => false).acquire(OWNER)).toBeUndefined();
  });

  it('steals a parseable lock whose pid is dead', () => {
    const f = new LockFixture();
    f.write(OTHER);

    const lock = f.lockFile(pid => pid === OWNER.pid).acquire(OWNER);

    expect(lock).toBeDefined();
    expect(f.content()).toEqual(OWNER);
    expect(f.files()).toEqual(['driver.lock']);
  });

  it('keeps a parseable lock held by a live pid however old it is', () => {
    const f = new LockFixture();
    f.writeAgedSeconds(JSON.stringify(OTHER), 3600);

    expect(f.lockFile(() => true).acquire(OWNER)).toBeUndefined();
    expect(f.content()).toEqual(OTHER);
  });

  it('reads the owner, and undefined when the lock is missing or unreadable', () => {
    const f = new LockFixture();
    const lock = f.lockFile(() => true);
    expect(lock.owner()).toBeUndefined();

    lock.acquire(OWNER);
    expect(lock.owner()).toEqual(OWNER);

    fs.writeFileSync(f.path, 'not json');
    expect(lock.owner()).toBeUndefined();
  });
});
