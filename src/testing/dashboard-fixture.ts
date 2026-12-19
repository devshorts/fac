import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';

import { FactoryPaths } from '../paths/factory-paths.js';
import { type WebRecord, WebRecordFile } from '../web/web-record-file.js';
import { FakeFactoryApp, taskView } from './fake-factory-app.js';
import { RecordingWebHost, type RecordingWebHostOptions } from './recording-web-host.js';

export const FAST_WATCH = { coalesceMs: 50, pollMs: 60_000 };
/** A record another live process wrote; RecordingWebHost treats every pid as alive by default. */
export const OTHER_LIVE_RECORD: WebRecord = {
  url: 'http://127.0.0.1:45678/',
  pid: 4242,
  startedAt: '2025-12-31T00:00:00.000Z',
};

/** A temp repo with one task and a RecordingWebHost serving from it; removed when the test finishes. */
export class DashboardFixture {
  private constructor(
    readonly root: string,
    readonly app: FakeFactoryApp
  ) {}

  static create(): DashboardFixture {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-dashboard-'));

    onTestFinished(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    const app = new FakeFactoryApp(new FactoryPaths(root), [taskView('T-001', { status: 'ready' })]);
    fs.mkdirSync(app.paths.tasksDir, { recursive: true });

    return new DashboardFixture(root, app);
  }

  host(options: Partial<RecordingWebHostOptions> = {}): RecordingWebHost {
    return new RecordingWebHost({ assetsDir: this.root, ...options });
  }

  recordBytes(): string {
    return fs.readFileSync(this.app.paths.webRecordFile, 'utf8');
  }

  recordExists(): boolean {
    return fs.existsSync(this.app.paths.webRecordFile);
  }

  /** Reads web.json whatever its pid. */
  records(): WebRecordFile {
    return new WebRecordFile(this.app.paths.webRecordFile, () => true);
  }
}
