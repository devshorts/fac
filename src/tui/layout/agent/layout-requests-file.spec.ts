import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { FactoryError } from '../../../engine/errors.js';
import { systemEnv } from '../../../env/runtime-env.js';
import { UiConfigFixture } from '../../../testing/ui-config-fixture.js';
import { LayoutRequestsFile, MAX_PAST_REQUESTS } from './layout-requests-file.js';

function pathIn(ui: UiConfigFixture): string {
  return path.join(ui.paths.layoutAgentDir, 'requests.json');
}

function open(file: string): LayoutRequestsFile {
  return new LayoutRequestsFile(file, systemEnv);
}

describe('LayoutRequestsFile', () => {
  it('keeps the newest requests, oldest first, for the next process', () => {
    const file = pathIn(UiConfigFixture.create());
    const numbers = Array.from({ length: MAX_PAST_REQUESTS + 2 }, (_, index) => index + 1);

    for (const number of numbers) {
      open(file).add({ request: `request ${number}`, result: `result ${number}` });
    }

    expect(
      open(file)
        .load()
        .map(({ request }) => request)
    ).toEqual(numbers.slice(2).map(number => `request ${number}`));
  });

  it.each([
    { name: 'missing', content: undefined },
    { name: 'not JSON', content: '{' },
    { name: 'of another shape', content: '{"requests": [{"request": 1}]}' },
  ])('starts over when the file is $name', ({ content }) => {
    const file = pathIn(UiConfigFixture.create());
    if (content !== undefined) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    expect(open(file).load()).toEqual([]);

    open(file).add({ request: 'Swap them', result: 'Swapped.' });

    expect(open(file).load()).toEqual([{ request: 'Swap them', result: 'Swapped.' }]);
  });

  it('names a file it cannot write', () => {
    const ui = UiConfigFixture.create();
    const blocked = path.join(ui.root, 'file');
    fs.writeFileSync(blocked, '');
    const file = path.join(blocked, 'requests.json');

    const add = () => {
      open(file).add({ request: 'Swap them', result: 'Swapped.' });
    };

    expect(add).toThrow(FactoryError);
    expect(add).toThrow(file);
  });
});
