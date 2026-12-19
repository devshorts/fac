import fs from 'node:fs';
import { z } from 'zod';

import type { PidProbe } from '../tasks/pid-lock-file.js';

export const WebRecordSchema = z.strictObject({
  url: z.url(),
  pid: z.number().int(),
  /** ISO time from RuntimeEnv. */
  startedAt: z.string(),
});
export type WebRecord = z.infer<typeof WebRecordSchema>;

/** .factory/web.json: the URL and pid of the live dashboard server (`fac web` or a TUI), so a second run reuses it. */
export class WebRecordFile {
  constructor(
    private readonly file: string,
    private readonly isPidAlive: PidProbe
  ) {}

  /** The record when the file exists, parses and names a live pid; undefined otherwise. */
  readLive(): WebRecord | undefined {
    const record = this.read();

    return record !== undefined && this.isPidAlive(record.pid) ? record : undefined;
  }

  /** Removes the file only when it names this pid, so a newer server's record survives. */
  removeIf(pid: number): void {
    if (this.read()?.pid === pid) {
      fs.rmSync(this.file, { force: true });
    }
  }

  /** Writes a temp file and renames it into place, so readers never see a partial record. */
  write(record: WebRecord): void {
    const temp = `${this.file}.${record.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`);
    fs.renameSync(temp, this.file);
  }

  private read(): WebRecord | undefined {
    try {
      const parsed = WebRecordSchema.safeParse(JSON.parse(fs.readFileSync(this.file, 'utf8')));

      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  }
}
