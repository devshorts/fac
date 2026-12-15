import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dashboardSplitStore, FileUiPreferences, UNSAVED_UI_PREFERENCES, uiPreferencesFile } from './ui-preferences.js';

describe('FileUiPreferences', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-ui-preferences-'));
    file = path.join(dir, 'config', 'fac', 'ui.yml');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('saves into a new directory and loads the value back', () => {
    new FileUiPreferences(file).save({ dashboardSplit: 0.375 });

    expect(fs.readFileSync(file, 'utf8')).toBe('dashboardSplit: 0.375\n');
    expect(new FileUiPreferences(file).load()).toEqual({ dashboardSplit: 0.375 });
  });

  it('loads a missing file as no preferences', () => {
    expect(new FileUiPreferences(file).load()).toEqual({});
  });

  it.each([
    { name: 'malformed YAML', content: 'dashboardSplit: [0.4\n' },
    { name: 'a ratio out of range', content: 'dashboardSplit: 1.5\n' },
    { name: 'a ratio that is not a number', content: 'dashboardSplit: wide\n' },
  ])('loads $name as no preferences', ({ content }) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);

    expect(new FileUiPreferences(file).load()).toEqual({});
  });

  it('drops keys it does not know', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'dashboardSplit: 0.5\nkeys:\n  quit: Q\n');

    expect(new FileUiPreferences(file).load()).toEqual({ dashboardSplit: 0.5 });
  });

  it('keeps keys it does not know when saving, and removes a cleared value', () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'dashboardSplit: 0.5\nkeys:\n  quit: Q\n');
    const preferences = new FileUiPreferences(file);

    preferences.save({ dashboardSplit: 0.25 });
    expect(fs.readFileSync(file, 'utf8')).toBe('dashboardSplit: 0.25\nkeys:\n  quit: Q\n');

    preferences.save({});
    expect(fs.readFileSync(file, 'utf8')).toBe('keys:\n  quit: Q\n');
  });

  it('throws when the file cannot be written', () => {
    fs.writeFileSync(path.join(dir, 'config'), 'a file, not a directory');

    expect(() => new FileUiPreferences(file).save({ dashboardSplit: 0.5 })).toThrow();
  });
});

describe('UNSAVED_UI_PREFERENCES', () => {
  it('loads no preferences, even after a save', () => {
    UNSAVED_UI_PREFERENCES.save({ dashboardSplit: 0.5 });

    expect(UNSAVED_UI_PREFERENCES.load()).toEqual({});
  });
});

describe('dashboardSplitStore', () => {
  let dir: string;
  let preferences: FileUiPreferences;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-dashboard-split-'));
    preferences = new FileUiPreferences(path.join(dir, 'ui.yml'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('saves the ratio as dashboardSplit and loads it back', () => {
    const split = dashboardSplitStore(preferences);

    split.save(0.4);

    expect(preferences.load()).toEqual({ dashboardSplit: 0.4 });
    expect(split.load()).toBe(0.4);
  });

  it('removes dashboardSplit when the ratio is reset', () => {
    preferences.save({ dashboardSplit: 0.4 });
    const split = dashboardSplitStore(preferences);

    split.save(undefined);

    expect(preferences.load()).toEqual({});
    expect(split.load()).toBeUndefined();
  });
});

describe('uiPreferencesFile', () => {
  it('uses XDG_CONFIG_HOME when it is set', () => {
    expect(uiPreferencesFile({ xdgConfigHome: '/xdg', home: '/home/me' })).toBe(path.join('/xdg', 'fac', 'ui.yml'));
  });

  it.each([undefined, ''])('falls back to ~/.config when XDG_CONFIG_HOME is %j', (xdgConfigHome) => {
    expect(uiPreferencesFile({ xdgConfigHome, home: '/home/me' })).toBe(path.join('/home/me', '.config', 'fac', 'ui.yml'));
  });
});
