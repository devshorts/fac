import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';

import { DriverHarness } from '../testing/driver-harness.js';
import { InboxReader } from './driver-inbox-reader.js';

const harnesses: DriverHarness[] = [];

afterEach(() => {
  harnesses.splice(0).forEach(created => {
    created.dispose();
  });
});

function inboxWith(lines: string[]): { reader: InboxReader; taskId: string } {
  const h = DriverHarness.create({
    workflow: { stages: [{ name: 'ship', description: 'Ship', run: 'true' }] },
    personas: [],
  });

  harnesses.push(h);
  const task = h.newTask();
  fs.writeFileSync(h.repo.paths.inboxFile(task.id), lines.map(line => `${line}\n`).join(''));

  return { reader: new InboxReader(h.store), taskId: task.id };
}

const pause = JSON.stringify({ type: 'pause', at: '2026-01-01T00:00:00.000Z' });
const resume = JSON.stringify({ type: 'resume', at: '2026-01-01T00:00:01.000Z' });

describe('InboxReader', () => {
  it('returns each event with the cursor just past its line, skipping malformed lines', () => {
    const { reader, taskId } = inboxWith(['not json', pause, '{"type":"bogus"}', resume, 'trailing junk']);

    const first = reader.next(taskId, 0);
    const second = reader.next(taskId, first.cursor);
    const end = reader.next(taskId, second.cursor);

    expect(first).toEqual({ event: JSON.parse(pause), cursor: 2 });
    expect(second).toEqual({ event: JSON.parse(resume), cursor: 4 });
    expect(end).toEqual({ event: undefined, cursor: 5 });
  });
});
