import fs from 'node:fs';
import { z } from 'zod';

const LockContentSchema = z.object({ pid: z.number().int(), startedAt: z.string() });
type LockContent = z.infer<typeof LockContentSchema>;
type LockRead = 'missing' | 'unreadable' | LockContent;

export type PidProbe = (pid: number) => boolean;

export const probePid: PidProbe = pid => {
  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
};

/** A lock this process took; release deletes the file only while it still holds our content. */
export interface HeldPidLock {
  release(): void;
}

interface LiveHolder {
  /** ISO; undefined while the lock file cannot be parsed. */
  readonly startedAt: string | undefined;
}

export interface PidLockFileOptions {
  path: string;
  isPidAlive: PidProbe;
  /** Suffix for the temporary names used while creating a lock and while stealing a stale one. */
  uniqueSuffix: () => string;
  /** Wall-clock time: compared with the lock file's mtime. */
  now: () => Date;
}

/** A writer links its lock into place with the content already written, so only a foreign or corrupt file stays unparseable this long. */
const UNPARSEABLE_LOCK_GRACE_MS = 10_000;

/**
 * A lock file that names its owner as {pid, startedAt}; created atomically by hard-linking a fully written temp file
 * into place. Stale when its pid no longer exists, or when it cannot be parsed and is older than the grace period.
 */
export class PidLockFile {
  constructor(private readonly options: PidLockFileOptions) {}

  acquire(owner: LockContent): HeldPidLock | undefined {
    if (this.tryCreate(owner)) {
      return this.lockFor(owner);
    }
    if (!this.stealIfStale()) {
      return undefined;
    }

    return this.tryCreate(owner) ? this.lockFor(owner) : undefined;
  }

  isHeldByLiveProcess(): boolean {
    return this.liveHolder() !== undefined;
  }

  liveHolder(): LiveHolder | undefined {
    const content = this.read(this.options.path);
    if (this.isStaleContent(content, this.options.path)) {
      return undefined;
    }

    return { startedAt: typeof content === 'object' ? content.startedAt : undefined };
  }

  /** Another process may have replaced the stale lock between our check and the rename; put a live one back. */
  private discardParked(parked: string): boolean {
    if (this.isStale(parked)) {
      fs.rmSync(parked, { force: true });

      return true;
    }
    this.restoreParked(parked);

    return false;
  }

  private isOlderThanGrace(filePath: string): boolean {
    let mtimeMs: number;
    try {
      mtimeMs = fs.statSync(filePath).mtimeMs;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return true;
      }
      throw error;
    }

    return this.options.now().getTime() - mtimeMs > UNPARSEABLE_LOCK_GRACE_MS;
  }

  private isStale(filePath: string): boolean {
    return this.isStaleContent(this.read(filePath), filePath);
  }

  private isStaleContent(content: LockRead, filePath: string): boolean {
    if (content === 'missing') {
      return true;
    }
    if (content === 'unreadable') {
      return this.isOlderThanGrace(filePath);
    }

    return !this.options.isPidAlive(content.pid);
  }

  private lockFor(owner: LockContent): HeldPidLock {
    return {
      release: () => {
        this.releaseIfOwned(owner);
      },
    };
  }

  private read(filePath: string): LockRead {
    let raw: string;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return 'missing';
      }
      throw error;
    }

    return parseLockContent(raw) ?? 'unreadable';
  }

  private releaseIfOwned(owner: LockContent): void {
    const content = this.read(this.options.path);
    if (typeof content === 'object' && content.pid === owner.pid && content.startedAt === owner.startedAt) {
      fs.rmSync(this.options.path, { force: true });
    }
  }

  private restoreParked(parked: string): void {
    try {
      fs.linkSync(parked, this.options.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error;
      }
    }

    fs.rmSync(parked, { force: true });
  }

  /** True when the path is free. A missing lock needs no rename, which could move aside one taken since. */
  private stealIfStale(): boolean {
    const content = this.read(this.options.path);
    if (content === 'missing') {
      return true;
    }
    if (!this.isStaleContent(content, this.options.path)) {
      return false;
    }
    const parked = `${this.options.path}.stale-${this.options.uniqueSuffix()}`;
    try {
      fs.renameSync(this.options.path, parked);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT';
    }

    return this.discardParked(parked);
  }

  private tryCreate(owner: LockContent): boolean {
    const staged = `${this.options.path}.new-${this.options.uniqueSuffix()}`;
    fs.writeFileSync(staged, JSON.stringify(owner), { flag: 'wx' });
    try {
      fs.linkSync(staged, this.options.path);

      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        return false;
      }
      throw error;
    } finally {
      fs.rmSync(staged, { force: true });
    }
  }
}

function parseLockContent(raw: string): LockContent | undefined {
  try {
    const parsed = LockContentSchema.safeParse(JSON.parse(raw));

    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
