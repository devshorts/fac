import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { UiConfigFixture } from '../testing/ui-config-fixture.js';
import { UiFile } from './ui-file.js';

describe('UiFile', () => {
  it.each([
    { name: 'an empty file', yaml: '' },
    { name: 'a file of comments', yaml: '# nothing yet\n' },
  ])('reads $name as no values', ({ yaml }) => {
    const { uiFile } = UiConfigFixture.with(yaml);

    expect(new UiFile(uiFile).read()).toEqual({ ok: true, values: {} });
  });

  it('reads a missing file, and one below a file, as no values', () => {
    const { uiFile } = UiConfigFixture.with('a: 1\n');

    expect(new UiFile(`${uiFile}.missing`).read()).toEqual({ ok: true, values: {} });
    expect(new UiFile(path.join(uiFile, 'below')).read()).toEqual({ ok: true, values: {} });
  });

  it('sets and removes keys and keeps the rest', () => {
    const { uiFile } = UiConfigFixture.with('a: 1\nb: 2\nc: 3\n');

    new UiFile(uiFile).update({ a: 5, b: undefined, d: 4 });

    expect(fs.readFileSync(uiFile, 'utf8')).toBe('a: 5\nc: 3\nd: 4\n');
  });

  it.each([
    { name: 'malformed YAML', yaml: 'layout: [0.4\n', problem: /^invalid YAML: [^\n]+$/ },
    { name: 'a list', yaml: '- 1\n', problem: /^expected a mapping$/ },
  ])('reports $name in one line and refuses to change the file', ({ yaml, problem }) => {
    const ui = UiConfigFixture.with(yaml);
    const file = new UiFile(ui.uiFile);

    expect(file.read()).toEqual({ ok: false, problem: expect.stringMatching(problem) as unknown });

    expect(() => {
      file.update({ a: 1 });
    }).toThrow(FactoryError);

    expect(() => {
      ui.preferences().save({ dashboardSplit: 0.5 });
    }).toThrow(FactoryError);

    expect(ui.contents().ui).toBe(yaml);
  });

  it('reports a file it cannot read', () => {
    const { root } = UiConfigFixture.create();

    expect(new UiFile(root).read()).toEqual({
      ok: false,
      problem: expect.stringMatching(/^could not read the file: EISDIR/) as unknown,
    });
  });

  it('keeps a symlinked file a link', () => {
    const { root, uiFile } = UiConfigFixture.with('a: 1\n');
    const link = path.join(root, 'ui-link.yml');
    fs.symlinkSync(uiFile, link);

    new UiFile(link).update({ a: 2 });

    expect(fs.readlinkSync(link)).toBe(uiFile);
    expect(fs.readFileSync(uiFile, 'utf8')).toBe('a: 2\n');
  });
});
