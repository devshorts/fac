import fs from 'node:fs';
import { expect, it } from 'vitest';

import { packageSkillFile } from '../config/init.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { CapturingCliContext } from '../testing/capturing-cli-context.js';
import { FakeFactoryApp } from '../testing/fake-factory-app.js';
import { allCommandSpecs } from './program.js';

it('the factory skill names only commands that exist', () => {
  const skill = fs.readFileSync(packageSkillFile(), 'utf8');
  const named = new Set([...skill.matchAll(/(?:^|`|&& )fac ([a-z][a-z-]*)/gm)].map(([, name]) => name));
  const specs = allCommandSpecs(new CapturingCliContext(new FakeFactoryApp(new FactoryPaths('/repo'), [])));
  const known = new Set(specs.map(({ name }) => name));

  expect([...named]).toEqual(expect.arrayContaining(['brainstorm', 'say', 'done']));
  expect([...named].filter(name => name !== 'help' && !known.has(name ?? ''))).toEqual([]);
});
