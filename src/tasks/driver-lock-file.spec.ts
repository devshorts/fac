import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DriverLockFile } from './driver-lock-file.js';

const OWNER = { pid: 100, startedAt: '2026-01-01T00:00:00.000Z' };
const OTHER = { pid: 200, startedAt: '2026-01-01T00:00:01.000Z' };

describe('DriverLockFile', () => {
  let dir: string;
  let lockPath: string;
  let now: Date;

  beforeEach(() => {
    now = new Date('2026-01-01T00:01:00.000Z');
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-lock-'));
    lockPath = path.join(dir, 'driver.lock');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function lockFile(isPidAlive: (pid: number) => boolean): DriverLockFile {
    return new DriverLockFile({ path: lockPath, isPidAlive, uniqueSuffix: () => 'x', now: () => now });
  }

  function writeLockAgedSeconds(content: string, ageSeconds: number): void {
    fs.writeFileSync(lockPath, content);
    const mtime = new Date(now.getTime() - ageSeconds * 1000);
    fs.utimesSync(lockPath, mtime, mtime);
  }

  it('puts back a lock that a live driver took between the stale check and the steal', () => {
    fs.writeFileSync(lockPath, JSON.stringify(OTHER));
    const answers = [false, true];

    const lock = lockFile(() => answers.shift() ?? true).acquire(OWNER);

    expect(lock).toBeUndefined();
    expect(JSON.parse(fs.readFileSync(lockPath, 'utf8'))).toEqual(OTHER);
    expect(fs.readdirSync(dir)).toEqual(['driver.lock']);
  });

  it('never moves aside a lock that was released and taken again before the steal', () => {
    fs.writeFileSync(lockPath, JSON.stringify(OTHER));
    const rename = vi.spyOn(fs, 'renameSync');
    const suffixes = ['create', 'next'];

    const lock = new DriverLockFile({
      path: lockPath,
      isPidAlive: () => true,
      uniqueSuffix: () => {
        const suffix = suffixes.shift() ?? 'last';
        if (suffix === 'next') {
          fs.writeFileSync(lockPath, JSON.stringify(OTHER));
        }

        return suffix;
      },
      now: () => now,
    });

    const link = fs.linkSync;

    vi.spyOn(fs, 'linkSync').mockImplementationOnce((from, to) => {
      try {
        link(from, to);
      } finally {
        fs.rmSync(lockPath);
      }
    });

    expect(lock.acquire(OWNER)).toBeUndefined();
    expect(rename).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(lockPath, 'utf8'))).toEqual(OTHER);
  });

  it('treats an unparseable lock as held', () => {
    writeLockAgedSeconds('', 0);

    expect(lockFile(() => false).isHeldByLiveProcess()).toBe(true);
    expect(lockFile(() => false).acquire(OWNER)).toBeUndefined();
  });

  it('creates the lock with its content in place and leaves no temporary file', () => {
    const lock = lockFile(() => true).acquire(OWNER);

    expect(lock).toBeDefined();
    expect(JSON.parse(fs.readFileSync(lockPath, 'utf8'))).toEqual(OWNER);
    expect(fs.readdirSync(dir)).toEqual(['driver.lock']);
  });

  it('leaves no lock behind when the process dies while writing the lock content', () => {
    const crash = (): never => {
      throw new Error('simulated crash');
    };

    vi.spyOn(fs, 'writeSync').mockImplementation(crash);
    vi.spyOn(fs, 'writeFileSync').mockImplementation(crash);

    expect(() => lockFile(() => false).acquire(OWNER)).toThrow('simulated crash');
    vi.restoreAllMocks();

    expect(fs.existsSync(lockPath)).toBe(false);
    expect(lockFile(() => false).acquire(OTHER)).toBeDefined();
  });

  it('treats an unparseable lock older than ten seconds as stale and steals it', () => {
    writeLockAgedSeconds('', 11);

    expect(lockFile(() => true).isHeldByLiveProcess()).toBe(false);
    const lock = lockFile(() => true).acquire(OWNER);

    expect(lock).toBeDefined();
    expect(JSON.parse(fs.readFileSync(lockPath, 'utf8'))).toEqual(OWNER);
    expect(fs.readdirSync(dir)).toEqual(['driver.lock']);
  });

  it('treats a partial lock written seconds ago as held', () => {
    writeLockAgedSeconds('{"pid": 2', 5);

    expect(lockFile(() => false).isHeldByLiveProcess()).toBe(true);
    expect(lockFile(() => false).acquire(OWNER)).toBeUndefined();
  });

  it('steals a parseable lock whose pid is dead', () => {
    fs.writeFileSync(lockPath, JSON.stringify(OTHER));

    const lock = lockFile(pid => pid === OWNER.pid).acquire(OWNER);

    expect(lock).toBeDefined();
    expect(JSON.parse(fs.readFileSync(lockPath, 'utf8'))).toEqual(OWNER);
    expect(fs.readdirSync(dir)).toEqual(['driver.lock']);
  });

  it('keeps a parseable lock held by a live pid however old it is', () => {
    writeLockAgedSeconds(JSON.stringify(OTHER), 3600);

    expect(lockFile(() => true).acquire(OWNER)).toBeUndefined();
    expect(JSON.parse(fs.readFileSync(lockPath, 'utf8'))).toEqual(OTHER);
  });
});
