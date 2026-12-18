import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import YAML from 'yaml';
import { z } from 'zod';

import { packageDefaultsDir } from '../config/init.js';
import { CaseVarsSchema } from './case-sandbox.js';

const EVALS = path.join(path.dirname(packageDefaultsDir()), 'evals');

const CaseSchema = z.object({
  vars: CaseVarsSchema,
  metadata: z.object({ persona: z.string() }),
  assert: z.array(z.unknown()).min(1),
});

it.each(fs.globSync('*/*/case.yaml', { cwd: EVALS }))('%s points at its own folder and has checks', file => {
  const { vars, metadata } = CaseSchema.parse(YAML.parse(fs.readFileSync(path.join(EVALS, file), 'utf8')));

  expect(vars.case).toBe(path.dirname(file));
  expect(metadata.persona).toBe(vars.persona);
  expect(fs.existsSync(path.join(EVALS, vars.case, 'task'))).toBe(true);
});
