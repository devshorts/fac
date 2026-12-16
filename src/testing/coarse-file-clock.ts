import fs from 'node:fs';

/** A file clock stuck on one tick: every write gets the same mtime, as when two writes fall within one kernel tick. */
export class CoarseFileClock {
  constructor(private readonly tick = new Date('2026-01-01T00:00:00.004Z')) {}

  /** Writes in place, as an agent does, then sets atime and mtime to the tick. */
  write(filePath: string, content: string): void {
    fs.writeFileSync(filePath, content);
    fs.utimesSync(filePath, this.tick, this.tick);
  }
}
