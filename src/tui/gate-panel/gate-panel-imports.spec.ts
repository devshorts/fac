import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { ShippedConfig } from '../../testing/shipped-config.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));

const SOURCES = fs
  .readdirSync(DIR)
  .filter(name => /(?<!\.spec)\.tsx?$/.test(name))
  .map(name => ({ name, text: fs.readFileSync(path.join(DIR, name), 'utf8') }));

describe('the gate panel', () => {
  it('imports nothing from the dashboard', () => {
    expect(SOURCES.length).toBeGreaterThan(0);
    expect(SOURCES.filter(({ text }) => /from '[^']*\/dashboard\//.test(text)).map(({ name }) => name)).toEqual([]);
  });

  it('names no stage or persona of the shipped config', () => {
    const { workflow, personas } = ShippedConfig.load();
    const names = [...workflow.stages.map(stage => stage.name), ...personas.keys()];
    const literals = new RegExp(`['"\`](?:${names.join('|')})['"\`]`);

    expect(names.length).toBeGreaterThan(0);
    expect(SOURCES.filter(({ text }) => literals.test(text)).map(({ name }) => name)).toEqual([]);
  });
});
