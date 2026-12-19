import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { stringContaining } from '../testing/asymmetric-matchers.js';
import { FactoryConfigError, loadFactoryConfig, parsePathRules } from './loader.js';
import {
  beforeGateOf,
  conflictWaitOf,
  enforcesPathRules,
  NO_TOOLS_RUNNER_RULE,
  OLLAMA_MODEL_RULE,
  runLimitsOf,
  sizeCapOf,
  waitsForDependencies,
} from './schema.js';

const WORKFLOW = `
stages:
  - name: plan
    description: Plan it
    persona: planner
  - name: ship
    description: Ship it
    run: echo ship
`;

const PLANNER = `
name: planner
description: Plans
prompt: Write a plan.
`;

class FactoryFixture {
  readonly paths: FactoryPaths;

  constructor(root: string) {
    this.paths = new FactoryPaths(root);
  }

  configError(): FactoryConfigError {
    try {
      loadFactoryConfig(this.paths);
    } catch (error) {
      if (error instanceof FactoryConfigError) {
        return error;
      }
      throw error;
    }

    throw new Error('expected loadFactoryConfig to throw FactoryConfigError');
  }

  write(relativeToFactory: string, content: string): void {
    const file = path.join(this.paths.factoryDir, relativeToFactory);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

describe('loadFactoryConfig', () => {
  let root: string;
  let fixture: FactoryFixture;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-loader-'));
    fixture = new FactoryFixture(root);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('loads the workflow, personas with defaults, context docs, and local notes', () => {
    fixture.write('factory.yaml', WORKFLOW);
    fixture.write('personas/planner.yaml', PLANNER);
    fixture.write('personas/planner.local.md', 'Prefer small steps.');
    fixture.write('context/b.md', 'second');
    fixture.write('context/a.md', 'first');
    fixture.write('context/README.md', 'for humans');
    fixture.write('context/notes.txt', 'ignored');

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.stages.map(stage => stage.name)).toEqual(['plan', 'ship']);
    expect(config.workflow.baseBranch).toBe('main');
    expect(config.personas.get('planner')).toMatchObject({ runner: 'claude', permissions: 'task-files', reads: [] });

    expect(config.contextDocs).toEqual([
      { name: 'a.md', content: 'first' },
      { name: 'b.md', content: 'second' },
    ]);

    expect(config.localNotes.get('planner')).toBe('Prefer small steps.');
  });

  it('throws a FactoryError pointing at fac init when factory.yaml is missing', () => {
    expect(() => loadFactoryConfig(fixture.paths)).toThrow(FactoryError);
    expect(() => loadFactoryConfig(fixture.paths)).toThrow(/run `fac init`/);
  });

  it('reports every schema issue with file and path', () => {
    fixture.write('factory.yaml', 'stages:\n  - name: plan\n    persona: planner\n    bogus: 1\n');
    fixture.write('personas/planner.yaml', 'name: planner\nrunner: gpt\nprompt: hi\n');

    const error = fixture.configError();

    const locations = error.issues.map(issue => `${issue.file} ${issue.path}`);
    expect(locations).toContain('.factory/personas/planner.yaml description');
    expect(locations).toContain('.factory/personas/planner.yaml runner');
    expect(locations.some(location => location.startsWith('.factory/factory.yaml stages.0'))).toBe(true);
    expect(error.message).toMatch(/^Invalid factory config \(\d+ problems\):\n {2}\.factory\//);
  });

  it('defaults maxParallel to 3', () => {
    fixture.write('factory.yaml', WORKFLOW);
    fixture.write('personas/planner.yaml', PLANNER);

    expect(loadFactoryConfig(fixture.paths).workflow.maxParallel).toBe(3);
  });

  it.each(['0', '1.5', '"3"'])('rejects maxParallel: %s naming the field', value => {
    fixture.write('factory.yaml', `maxParallel: ${value}\n${WORKFLOW}`);
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues.map(issue => issue.path)).toEqual(['maxParallel']);
    expect(error.message).toContain('maxParallel');
  });

  it('accepts pruneAfterDays: 7', () => {
    fixture.write('factory.yaml', `pruneAfterDays: 7\n${WORKFLOW}`);
    fixture.write('personas/planner.yaml', PLANNER);

    expect(loadFactoryConfig(fixture.paths).workflow.pruneAfterDays).toBe(7);
  });

  it.each(['0', '-1', '1.5', '"7"'])('rejects pruneAfterDays: %s naming the field', value => {
    fixture.write('factory.yaml', `pruneAfterDays: ${value}\n${WORKFLOW}`);
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues.map(issue => issue.path)).toEqual(['pruneAfterDays']);
    expect(error.message).toContain('pruneAfterDays');
  });

  it('rejects maxCycles below 1', () => {
    fixture.write('factory.yaml', `maxCycles: 0\n${WORKFLOW}`);

    expect(() => loadFactoryConfig(fixture.paths)).toThrow(/maxCycles/);
  });

  it('rejects a persona whose name differs from its file stem', () => {
    fixture.write('factory.yaml', WORKFLOW);
    fixture.write('personas/planner.yaml', PLANNER.replace('name: planner', 'name: architect'));

    const error = fixture.configError();

    expect(error.issues).toContainEqual({
      file: '.factory/personas/planner.yaml',
      path: 'name',
      message: 'name "architect" must match the file name "planner"',
    });
  });

  it('rejects a stage that names an unknown persona', () => {
    fixture.write('factory.yaml', WORKFLOW);

    const error = fixture.configError();

    expect(error.issues).toEqual([
      expect.objectContaining({ file: '.factory/factory.yaml', path: 'stages.0.persona' }),
    ]);

    expect(error.message).toContain('unknown persona "planner"');
  });

  it('reports invalid YAML as a file-level issue', () => {
    fixture.write('factory.yaml', 'stages: [\n');

    const error = fixture.configError();

    expect(error.issues[0]).toMatchObject({ file: '.factory/factory.yaml', path: '' });
    expect(error.message).toContain('.factory/factory.yaml: invalid YAML');
  });

  it('rejects a vars.check with shell metacharacters', () => {
    fixture.write('factory.yaml', WORKFLOW + "vars:\n  check: 'pnpm test | tee out'\n");
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues).toContainEqual({
      file: '.factory/factory.yaml',
      path: 'vars.check',
      message: stringContaining('contains "|"'),
    });

    expect(error.message).toContain('.factory/factory.yaml vars.check:');
  });

  it('rejects the apply-onboarding action in factory.yaml', () => {
    fixture.write('factory.yaml', `${WORKFLOW}  - name: apply\n    description: Apply\n    action: apply-onboarding\n`);
    fixture.write('personas/planner.yaml', PLANNER);

    expect(fixture.configError().issues).toEqual([
      {
        file: '.factory/factory.yaml',
        path: 'stages.2.action',
        message: 'apply-onboarding runs only in the onboarding workflow; remove this stage',
      },
    ]);
  });

  it('rejects the trial-checks action in factory.yaml', () => {
    fixture.write('factory.yaml', `${WORKFLOW}  - name: trials\n    description: Trials\n    action: trial-checks\n`);
    fixture.write('personas/planner.yaml', PLANNER);

    expect(fixture.configError().issues).toEqual([
      {
        file: '.factory/factory.yaml',
        path: 'stages.2.action',
        message: 'trial-checks runs only in the onboarding workflow; remove this stage',
      },
    ]);
  });

  it('accepts an empty vars.check', () => {
    fixture.write('factory.yaml', WORKFLOW + "vars:\n  check: ''\n");
    fixture.write('personas/planner.yaml', PLANNER);

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.vars.check).toBe('');
  });

  it('rejects conflictLoops below 1', () => {
    fixture.write('factory.yaml', WORKFLOW.replace('    run: echo ship', '    run: echo ship\n    conflictLoops: 0'));
    fixture.write('personas/planner.yaml', PLANNER);

    const locations = fixture.configError().issues.map(issue => `${issue.file} ${issue.path}`);

    expect(locations.some(location => location.startsWith('.factory/factory.yaml stages.1'))).toBe(true);
  });

  it('keeps a persona stage conflictLoops', () => {
    fixture.write(
      'factory.yaml',
      WORKFLOW.replace('    persona: planner', '    persona: planner\n    conflictLoops: 7')
    );

    fixture.write('personas/planner.yaml', PLANNER);

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.stages[0]).toMatchObject({ conflictLoops: 7 });
  });

  it('accepts waitForDependencies on persona, group and command stages', () => {
    fixture.write(
      'factory.yaml',
      `
stages:
  - { name: plan, description: Plan it, persona: planner, waitForDependencies: true }
  - { name: check, description: Check it, personas: [{ persona: planner }], waitForDependencies: true }
  - { name: ship, description: Ship it, run: echo ship, waitForDependencies: true }
  - { name: tidy, description: Tidy up, run: echo tidy }
`
    );

    fixture.write('personas/planner.yaml', PLANNER);

    const { stages } = loadFactoryConfig(fixture.paths).workflow;

    expect(stages.map(waitsForDependencies)).toEqual([true, true, true, false]);
  });

  it('rejects waitForDependencies on a cleanup stage', () => {
    const cleanup = '  - { name: tidy, description: Tidy up, action: cleanup, waitForDependencies: true }\n';
    fixture.write('factory.yaml', WORKFLOW + cleanup);
    fixture.write('personas/planner.yaml', PLANNER);

    const [issue, ...others] = fixture.configError().issues;

    expect(issue?.path).toMatch(/^stages\.2/);
    expect(issue?.message).toContain('waitForDependencies');
    expect(others).toEqual([]);
  });

  it('rejects a second brainstormStop and names the first', () => {
    fixture.write(
      'factory.yaml',
      `
stages:
  - { name: plan, description: Plan it, persona: planner, brainstormStop: true }
  - { name: check, description: Check it, personas: [{ persona: planner }], brainstormStop: true }
`
    );

    fixture.write('personas/planner.yaml', PLANNER);

    expect(fixture.configError().issues).toMatchObject([
      { path: 'stages.1.brainstormStop', message: 'brainstormStop is already set on stage "plan" (stage "check")' },
    ]);
  });

  describe('waitForConflicts', () => {
    function writeShip(fields: string): void {
      fixture.write('factory.yaml', `${WORKFLOW}${fields}`);
      fixture.write('personas/planner.yaml', PLANNER);
    }

    it.each([
      { value: 'true', expected: { maxMinutes: 60 } },
      { value: '{ maxMinutes: 5 }', expected: { maxMinutes: 5 } },
      { value: 'false', expected: undefined },
    ])('reads $value as $expected', ({ value, expected }) => {
      writeShip(`    waitForConflicts: ${value}\n`);

      const [plan, ship] = loadFactoryConfig(fixture.paths).workflow.stages.map(conflictWaitOf);

      expect(plan).toBeUndefined();
      expect(ship).toEqual(expected);
    });

    it('rejects a limit of 0 and a cleanup stage', () => {
      writeShip('    waitForConflicts: { maxMinutes: 0 }\n');
      expect(fixture.configError().issues.map(issue => issue.path)).toEqual([stringContaining('stages.1')]);

      writeShip('  - { name: tidy, description: Tidy up, action: cleanup, waitForConflicts: true }\n');
      const { issues } = fixture.configError();
      expect(issues.map(issue => issue.path)).toEqual([stringContaining('stages.2')]);
      expect(issues[0]?.message).toContain('waitForConflicts');
    });
  });

  describe('limits', () => {
    function writeLimits(input: { workflow?: string; plan?: string; ship?: string }): void {
      const { workflow = '{}', plan = '{}', ship } = input;

      const stages = [
        `{ name: plan, description: Plan it, persona: planner, limits: ${plan} }`,
        '{ name: check, description: Check it, personas: [{ persona: planner }] }',
        `{ name: ship, description: Ship it, run: echo ship${ship === undefined ? '' : `, limits: ${ship}`} }`,
      ];

      fixture.write('factory.yaml', `limits: ${workflow}\nstages:\n  - ${stages.join('\n  - ')}\n`);
      fixture.write('personas/planner.yaml', PLANNER);
    }

    it("replaces limits.run as a whole with a stage's own limits", () => {
      writeLimits({
        workflow: '{ run: { maxCostUsd: 10, maxMinutes: 60 }, task: { maxCostUsd: 50 } }',
        plan: '{ maxMinutes: 0.5 }',
      });

      const { workflow } = loadFactoryConfig(fixture.paths);

      expect(workflow.limits?.task).toEqual({ maxCostUsd: 50 });
      expect(runLimitsOf(workflow, 'plan')).toEqual({ maxMinutes: 0.5 });
      expect(runLimitsOf(workflow, 'check')).toEqual({ maxCostUsd: 10, maxMinutes: 60 });
    });

    it('has no limits without the settings', () => {
      fixture.write('factory.yaml', WORKFLOW);
      fixture.write('personas/planner.yaml', PLANNER);

      const { workflow } = loadFactoryConfig(fixture.paths);

      expect(workflow.limits).toBeUndefined();
      expect(runLimitsOf(workflow, 'plan')).toEqual({});
    });

    const keys = [
      { path: 'limits.run.maxCostUsd', write: (value: string) => ({ workflow: `{ run: { maxCostUsd: ${value} } }` }) },
      { path: 'limits.run.maxMinutes', write: (value: string) => ({ workflow: `{ run: { maxMinutes: ${value} } }` }) },
      {
        path: 'limits.task.maxCostUsd',
        write: (value: string) => ({ workflow: `{ task: { maxCostUsd: ${value} } }` }),
      },
      { path: 'stages.0.limits.maxCostUsd', write: (value: string) => ({ plan: `{ maxCostUsd: ${value} }` }) },
      { path: 'stages.0.limits.maxMinutes', write: (value: string) => ({ plan: `{ maxMinutes: ${value} }` }) },
    ];

    const cases = keys.flatMap(key => ['0', '-1', 'ten'].map(value => ({ ...key, value })));

    it.each(cases)('rejects $path: $value, which is not a positive number', ({ path: issuePath, write, value }) => {
      writeLimits(write(value));

      expect(fixture.configError().issues.map(issue => issue.path)).toEqual([issuePath]);
    });

    it('rejects limits on a stage that runs no persona', () => {
      writeLimits({ ship: '{ maxMinutes: 5 }' });

      const { issues } = fixture.configError();

      expect(issues.map(issue => issue.path)).toEqual([stringContaining('stages.2')]);
      expect(issues[0]?.message).toContain('limits');
    });
  });

  describe('sizeCap', () => {
    const FILE = '.factory/factory.yaml';
    const GATED_PLAN = 'name: plan, description: Plan it, gate: if-needed';

    function writeStage(fields: string, planner = `${PLANNER}writes: [plan.md]\n`): void {
      fixture.write('factory.yaml', `stages:\n  - { ${fields} }\n`);
      fixture.write('personas/planner.yaml', planner);
    }

    it('loads it on a persona stage and on a group stage', () => {
      fixture.write(
        'factory.yaml',
        `
stages:
  - name: plan
    description: Plan it
    persona: planner
    gate: if-needed
    sizeCap: { file: plan.md, maxFiles: 10, maxLines: 400, splitFiles: [rest.md] }
  - name: check
    description: Check it
    personas: [{ persona: planner }]
    gate: human
    sizeCap: { file: plan.md, maxLines: 400 }
  - { name: ship, description: Ship it, run: echo ship }
`
      );

      fixture.write('personas/planner.yaml', `${PLANNER}writes: [plan.md]\n`);

      expect(loadFactoryConfig(fixture.paths).workflow.stages.map(sizeCapOf)).toEqual([
        { file: 'plan.md', maxFiles: 10, maxLines: 400, splitFiles: ['rest.md'] },
        { file: 'plan.md', maxLines: 400 },
        undefined,
      ]);
    });

    it('accepts a file the persona captures its final message to', () => {
      writeStage(
        `${GATED_PLAN}, persona: planner, sizeCap: { file: plan.md, maxLines: 400 }`,
        `${PLANNER}captureTo: plan.md\n`
      );

      expect(() => loadFactoryConfig(fixture.paths)).not.toThrow();
    });

    it.each([
      {
        problem: 'with a split file that is the size file',
        fields: `${GATED_PLAN}, persona: planner, sizeCap: { file: plan.md, maxLines: 400, splitFiles: [plan.md] }`,
        path: 'stages.0.sizeCap',
        message: 'splitFiles must not list file (stage "plan")',
      },
      {
        problem: 'without a cap',
        fields: `${GATED_PLAN}, persona: planner, sizeCap: { file: plan.md }`,
        path: 'stages.0.sizeCap',
        message: 'set maxFiles, maxLines or both (stage "plan")',
      },
      {
        problem: 'with gate: auto',
        fields: 'name: plan, description: Plan it, persona: planner, sizeCap: { file: plan.md, maxLines: 400 }',
        path: 'stages.0.sizeCap',
        message: 'sizeCap needs gate: human or if-needed (stage "plan")',
      },
      {
        problem: 'with a file no persona of the stage writes',
        fields: `${GATED_PLAN}, persona: planner, sizeCap: { file: size.md, maxLines: 400 }`,
        path: 'stages.0.sizeCap',
        message: 'no persona of this stage writes size.md',
      },
      {
        problem: 'with a file no persona of the group writes',
        fields: `${GATED_PLAN}, personas: [{ persona: planner }], sizeCap: { file: size.md, maxLines: 400 }`,
        path: 'stages.0.sizeCap',
        message: 'no persona of this stage writes size.md',
      },
      {
        problem: 'only for the unknown persona when the stage names one',
        fields: `${GATED_PLAN}, persona: drafter, sizeCap: { file: size.md, maxLines: 400 }`,
        path: 'stages.0.persona',
        message: 'unknown persona "drafter" (no .factory/personas/drafter.yaml)',
      },
    ])('rejects it $problem', ({ fields, path: issuePath, message }) => {
      writeStage(fields);

      expect(fixture.configError().issues).toEqual([{ file: FILE, path: issuePath, message }]);
    });

    it('rejects it on a command stage', () => {
      writeStage('name: ship, description: Ship it, run: echo ship, sizeCap: { file: plan.md, maxLines: 400 }');

      const [issue, ...others] = fixture.configError().issues;

      expect(issue?.path).toMatch(/^stages\.0/);
      expect(issue?.message).toContain('sizeCap');
      expect(others).toEqual([]);
    });
  });

  it('accepts publishesBranch on a command stage only', () => {
    const publish = (runs: string) => `  - { name: publish, description: Publish, ${runs}, publishesBranch: true }\n`;
    fixture.write('personas/planner.yaml', PLANNER);
    fixture.write('factory.yaml', WORKFLOW + publish('run: git push'));

    expect(loadFactoryConfig(fixture.paths).workflow.stages.at(-1)).toMatchObject({ publishesBranch: true });

    fixture.write('factory.yaml', WORKFLOW + publish('persona: planner'));

    expect(
      fixture
        .configError()
        .issues.map(issue => issue.message)
        .join()
    ).toContain('publishesBranch');
  });

  it('accepts proposesSplit on a persona stage with a gate and rejects it with gate auto', () => {
    const withSplit = (gate: string): string =>
      WORKFLOW.replace('    persona: planner', `    persona: planner\n    proposesSplit: true\n    gate: ${gate}`);

    fixture.write('personas/planner.yaml', PLANNER);
    fixture.write('factory.yaml', withSplit('if-needed'));
    expect(loadFactoryConfig(fixture.paths).workflow.stages[0]).toMatchObject({ proposesSplit: true });

    fixture.write('factory.yaml', withSplit('auto'));

    expect(fixture.configError().message).toContain(
      'stages.0.proposesSplit: proposesSplit needs gate: human or if-needed'
    );
  });

  describe('beforeGate', () => {
    function writeStage(fields: string): void {
      fixture.write('factory.yaml', `stages:\n  - { name: plan, description: Plan it, ${fields} }\n`);
      fixture.write('personas/planner.yaml', PLANNER);
    }

    it.each([
      { stage: 'a persona stage', runs: 'persona: planner' },
      { stage: 'a group stage', runs: 'personas: [{ persona: planner }]' },
    ])('loads it on $stage and gives it 10 minutes', ({ runs }) => {
      writeStage(`${runs}, gate: if-needed, beforeGate: { run: echo hi }`);

      expect(loadFactoryConfig(fixture.paths).workflow.stages.map(beforeGateOf)).toEqual([
        { run: 'echo hi', maxMinutes: 10 },
      ]);
    });

    it('rejects it with gate: auto', () => {
      writeStage('persona: planner, beforeGate: { run: echo hi }');

      expect(fixture.configError().issues).toEqual([
        {
          file: '.factory/factory.yaml',
          path: 'stages.0.beforeGate',
          message: 'beforeGate needs gate: human or if-needed (stage "plan")',
        },
      ]);
    });

    it('rejects it on a command stage', () => {
      writeStage('run: echo ship, gate: human, beforeGate: { run: echo hi }');

      expect(fixture.configError().issues[0]?.message).toContain('beforeGate');
    });
  });

  it('accepts a stage gateNote', () => {
    fixture.write(
      'factory.yaml',
      WORKFLOW.replace('    persona: planner', '    persona: planner\n    gateNote: some text')
    );

    fixture.write('personas/planner.yaml', PLANNER);

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.stages[0]?.gateNote).toBe('some text');
  });

  it('names gateNote when it is not a string', () => {
    fixture.write('factory.yaml', WORKFLOW.replace('    persona: planner', '    persona: planner\n    gateNote: 5'));
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues.map(issue => issue.path)).toContain('stages.0.gateNote');
  });

  it.each([["''"], ["'   '"], ['"a\\nb"']])('rejects the blank or multiline gateNote %s', yamlValue => {
    fixture.write(
      'factory.yaml',
      WORKFLOW.replace('    persona: planner', `    persona: planner\n    gateNote: ${yamlValue}`)
    );

    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues.map(issue => issue.path)).toContain('stages.0.gateNote');
  });

  it('rejects an unknown gateNote placeholder', () => {
    fixture.write(
      'factory.yaml',
      WORKFLOW.replace('    persona: planner', "    persona: planner\n    gateNote: 'Ships ${FAC_NOPE}'")
    );

    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues).toEqual([
      {
        file: '.factory/factory.yaml',
        path: 'stages.0.gateNote',
        message: 'gateNote names unknown placeholder ${FAC_NOPE} (stage "plan")',
      },
    ]);
  });

  it('checks FAC_VAR_ placeholders against vars', () => {
    const workflow = WORKFLOW.replace(
      '    persona: planner',
      "    persona: planner\n    gateNote: 'Runs ${FAC_VAR_CHECK}'"
    );

    fixture.write('personas/planner.yaml', PLANNER);
    fixture.write('factory.yaml', workflow);

    expect(fixture.configError().message).toContain('${FAC_VAR_CHECK}');

    fixture.write('factory.yaml', workflow + "vars:\n  check: ''\n");

    expect(loadFactoryConfig(fixture.paths).workflow.stages[0]?.gateNote).toBe('Runs ${FAC_VAR_CHECK}');
  });

  it('loads a stage with sizes', () => {
    fixture.write('factory.yaml', WORKFLOW.replace('persona: planner', 'persona: planner\n    sizes: [large]'));
    fixture.write('personas/planner.yaml', PLANNER);

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.stages[0]?.sizes).toEqual(['large']);
  });

  it.each([['[huge]'], ['[]']])('rejects sizes %s naming the field and the stage', sizes => {
    fixture.write('factory.yaml', WORKFLOW.replace('persona: planner', `persona: planner\n    sizes: ${sizes}`));
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.message).toContain('stages.0.sizes');
    expect(error.message).toContain('(stage "plan")');
  });

  it('accepts skipWhen: sizeSet', () => {
    fixture.write('factory.yaml', WORKFLOW.replace('persona: planner', 'persona: planner\n    skipWhen: sizeSet'));
    fixture.write('personas/planner.yaml', PLANNER);

    expect(loadFactoryConfig(fixture.paths).workflow.stages[0]?.skipWhen).toBe('sizeSet');
  });

  it('rejects an unknown skipWhen', () => {
    fixture.write('factory.yaml', WORKFLOW.replace('persona: planner', 'persona: planner\n    skipWhen: always'));
    fixture.write('personas/planner.yaml', PLANNER);

    expect(fixture.configError().issues.map(issue => issue.path)).toEqual(['stages.0.skipWhen']);
  });

  it.each([
    ['a missing stage', 'ghost'],
    ['a later stage', 'review'],
    ['a command stage', 'ship'],
  ])('rejects skipUnless naming %s', (_name, ref) => {
    const workflow = `
stages:
  - name: ship
    description: Ship it
    run: echo ship
  - name: plan
    description: Plan it
    persona: planner
    skipUnless: { stage: ${ref}, signal: FINDINGS }
  - name: review
    description: Review it
    persona: planner
`;

    fixture.write('factory.yaml', workflow);
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues).toEqual([
      {
        file: '.factory/factory.yaml',
        path: 'stages.1.skipUnless.stage',
        message: `skipUnless.stage "${ref}" must name an earlier persona stage (stage "plan")`,
      },
    ]);
  });

  describe('stages with several personas', () => {
    const FILE = '.factory/factory.yaml';
    const TASTERS = ['salt', 'heat', 'sour'];

    function writeTasters(extra: Partial<Record<string, string>> = {}): void {
      for (const name of TASTERS) {
        const own = extra[name] ?? `writes: [${name}.md]\n`;
        fixture.write(`personas/${name}.yaml`, `name: ${name}\ndescription: Tastes\nprompt: Taste it.\n${own}`);
      }
    }

    /** A workflow whose only stage is taste, with `entries` as its flow-style personas and `fields` as more keys. */
    function writeTaste(entries: readonly string[], fields: readonly string[] = []): void {
      const lines = [
        'stages:',
        '  - name: taste',
        '    description: Taste it',
        ...fields.map(field => `    ${field}`),
        '    personas:',
        ...entries.map(entry => `      - ${entry}`),
      ];

      fixture.write('factory.yaml', `${lines.join('\n')}\n`);
    }

    it('loads the entries with their overrides and sizes', () => {
      writeTasters();

      writeTaste([
        '{ persona: salt, sizes: [medium, large] }',
        '{ persona: heat, reads: [brief.md], writes: [warm.md] }',
      ]);

      const { workflow, personas } = loadFactoryConfig(fixture.paths);

      expect(workflow.stages[0]).toEqual({
        name: 'taste',
        description: 'Taste it',
        gate: 'auto',
        gateByRisk: false,
        scoresRisk: false,
        maxLoops: 2,
        conflictLoops: 2,
        personas: [
          { persona: 'salt', sizes: ['medium', 'large'] },
          { persona: 'heat', reads: ['brief.md'], writes: ['warm.md'] },
        ],
      });

      expect(personas.get('salt')?.runsCheck).toBe(true);
    });

    it('loads a list of one persona', () => {
      writeTasters();
      writeTaste(['{ persona: salt }']);

      expect(loadFactoryConfig(fixture.paths).workflow.stages[0]).toMatchObject({ personas: [{ persona: 'salt' }] });
    });

    it.each([
      {
        problem: 'an unknown persona',
        entries: ['{ persona: salt }', '{ persona: bitter }'],
        path: 'stages.0.personas.1.persona',
        message: 'unknown persona "bitter" (no .factory/personas/bitter.yaml)',
      },
      {
        problem: 'a persona with full permissions',
        personas: { heat: 'permissions: full\n' },
        entries: ['{ persona: salt }', '{ persona: heat }'],
        path: 'stages.0.personas.1.persona',
        message: 'persona "heat" has permissions: full; the personas of a stage share one worktree',
      },
      {
        problem: 'two personas that write one file',
        entries: ['{ persona: salt }', '{ persona: heat, writes: [salt.md] }'],
        path: 'stages.0.personas',
        message: '"salt" and "heat" both write salt.md',
      },
      {
        problem: 'a persona that captures to a file another writes, for sizes that do not overlap',
        personas: { sour: 'captureTo: salt.md\n' },
        entries: ['{ persona: salt, sizes: [small] }', '{ persona: sour, sizes: [medium, large] }'],
        path: 'stages.0.personas',
        message: '"salt" and "sour" both write salt.md',
      },
      {
        problem: 'a persona listed twice',
        entries: ['{ persona: salt }', '{ persona: heat }', '{ persona: salt }'],
        path: 'stages.0.personas.2.persona',
        message: 'persona "salt" is listed twice (stage "taste")',
      },
      {
        problem: 'a size that no entry runs for',
        entries: ['{ persona: salt, sizes: [medium] }', '{ persona: heat, sizes: [large] }'],
        path: 'stages.0.personas',
        message: 'no persona runs for size small (stage "taste")',
      },
      {
        problem: 'an ollama escalate step without a model on one entry',
        entries: ['{ persona: salt }', '{ persona: heat, escalate: [{ after: 1, runner: ollama }] }'],
        path: 'stages.0.personas.1.escalate.0.model',
        message: OLLAMA_MODEL_RULE,
      },
    ])('rejects $problem', ({ personas, entries, path: issuePath, message }) => {
      writeTasters(personas);
      writeTaste(entries);

      expect(fixture.configError().issues).toEqual([{ file: FILE, path: issuePath, message }]);
    });

    it.each(['human', 'if-needed'])('accepts gate: %s', gate => {
      writeTasters();
      writeTaste(['{ persona: salt }', '{ persona: heat }'], [`gate: ${gate}`]);

      expect(loadFactoryConfig(fixture.paths).workflow.stages[0]?.gate).toBe(gate);
    });

    it('checks sizes only against the sizes the stage runs for', () => {
      writeTasters();

      writeTaste(
        ['{ persona: salt, sizes: [medium] }', '{ persona: heat, sizes: [large] }'],
        ['sizes: [medium, large]']
      );

      expect(loadFactoryConfig(fixture.paths).workflow.stages[0]?.sizes).toEqual(['medium', 'large']);
    });

    it('reports an empty list once', () => {
      fixture.write('factory.yaml', 'stages:\n  - { name: taste, description: Taste it, personas: [] }\n');

      expect(fixture.configError().issues).toEqual([
        { file: FILE, path: 'stages.0.personas', message: stringContaining('Too small') },
      ]);
    });

    it('accepts a persona that captures its final message to a file it also writes', () => {
      writeTasters({ sour: 'writes: [sour.md]\ncaptureTo: sour.md\n' });
      writeTaste(['{ persona: salt }', '{ persona: sour }']);

      expect(() => loadFactoryConfig(fixture.paths)).not.toThrow();
    });

    it('accepts a skipUnless that names the stage', () => {
      writeTasters();
      writeTaste(['{ persona: salt }', '{ persona: heat }']);
      const taste = fs.readFileSync(path.join(root, FILE), 'utf8');

      fixture.write(
        'factory.yaml',
        `${taste}  - { name: ship, description: Ship it, run: echo, skipUnless: { stage: taste, signal: BLAND } }\n`
      );

      expect(loadFactoryConfig(fixture.paths).workflow.stages[1]?.skipUnless).toEqual({
        stage: 'taste',
        signal: 'BLAND',
      });
    });

    it('reports both mistakes in one entry', () => {
      writeTasters();
      writeTaste(['{ persona: 5, sizes: [huge] }']);

      const { issues } = fixture.configError();

      expect(issues.map(issue => issue.path)).toEqual(['stages.0.personas.0.persona', 'stages.0.personas.0.sizes.0']);
    });

    it('reports a persona listed twice and an uncovered size in one stage', () => {
      writeTasters();
      writeTaste(['{ persona: salt, sizes: [medium] }', '{ persona: salt, sizes: [large] }']);

      const { issues } = fixture.configError();

      expect(issues.map(issue => issue.path)).toEqual(['stages.0.personas.1.persona', 'stages.0.personas']);
    });

    it('reports a persona listed twice while another stage is invalid', () => {
      writeTasters();
      writeTaste(['{ persona: salt }', '{ persona: salt }']);
      const taste = fs.readFileSync(path.join(root, FILE), 'utf8');
      fixture.write('factory.yaml', `${taste}  - { name: ship, run: echo }\n`);

      const { issues } = fixture.configError();

      expect(issues.map(issue => issue.path)).toEqual(['stages.0.personas.1.persona', 'stages.1.description']);
    });
  });

  it('loads a persona lowEffort block, and none when the persona has no block', () => {
    fixture.write('factory.yaml', WORKFLOW);
    fixture.write('personas/planner.yaml', `${PLANNER}lowEffort: { model: sonnet, effort: low }\n`);
    fixture.write('personas/critic.yaml', PLANNER.replace('name: planner', 'name: critic'));

    const { personas } = loadFactoryConfig(fixture.paths);

    expect(personas.get('planner')?.lowEffort).toEqual({ model: 'sonnet', effort: 'low' });
    expect(personas.get('critic')?.lowEffort).toBeUndefined();
  });

  it.each(['{ modle: sonnet }', '{}'])('rejects lowEffort: %s naming the field', value => {
    fixture.write('factory.yaml', WORKFLOW);
    fixture.write('personas/planner.yaml', `${PLANNER}lowEffort: ${value}\n`);

    const { issues } = fixture.configError();

    expect(issues).toContainEqual(
      expect.objectContaining({ file: '.factory/personas/planner.yaml', path: 'lowEffort' })
    );
  });

  it.each([
    { yaml: 'default', fixWith: 'default' },
    { yaml: '{ conflict: low-effort, failure: default }', fixWith: { conflict: 'low-effort', failure: 'default' } },
  ])('loads fixWith: $yaml on a persona stage', ({ yaml, fixWith }) => {
    fixture.write('factory.yaml', WORKFLOW.replace('persona: planner\n', `persona: planner\n    fixWith: ${yaml}\n`));
    fixture.write('personas/planner.yaml', PLANNER);

    expect(loadFactoryConfig(fixture.paths).workflow.stages[0]).toMatchObject({ fixWith });
  });

  it.each([
    { yaml: 'default', fixWith: 'default' },
    { yaml: '{ conflict: low-effort, failure: default }', fixWith: { conflict: 'low-effort', failure: 'default' } },
  ])('loads fixWith: $yaml on a stage with a personas list', ({ yaml, fixWith }) => {
    const personas = `personas: [{ persona: planner }]\n    fixWith: ${yaml}\n`;
    fixture.write('factory.yaml', WORKFLOW.replace('persona: planner\n', personas));
    fixture.write('personas/planner.yaml', PLANNER);

    expect(loadFactoryConfig(fixture.paths).workflow.stages[0]).toMatchObject({ fixWith });
  });

  it.each([
    {
      name: 'an unknown value',
      yaml: WORKFLOW.replace('persona: planner\n', 'persona: planner\n    fixWith: cheap\n'),
    },
    {
      name: 'an unknown cause',
      yaml: WORKFLOW.replace('persona: planner\n', 'persona: planner\n    fixWith: { review: default }\n'),
    },
    { name: 'a command stage', yaml: `${WORKFLOW}    fixWith: default\n` },
  ])('rejects a fixWith with $name', ({ yaml }) => {
    fixture.write('factory.yaml', yaml);
    fixture.write('personas/planner.yaml', PLANNER);

    expect(fixture.configError().message).toContain('fixWith');
  });

  it('loads an ollama persona and escalate steps, with the default server', () => {
    fixture.write(
      'factory.yaml',
      WORKFLOW.replace(
        'persona: planner\n',
        'persona: planner\n    escalate: [{ after: 1, runner: claude, model: sonnet }]\n'
      )
    );

    fixture.write('personas/planner.yaml', `${PLANNER}runner: ollama\nmodel: qwen3-coder:30b\n`);

    const { personas, workflow } = loadFactoryConfig(fixture.paths);

    expect(personas.get('planner')).toMatchObject({ runner: 'ollama', model: 'qwen3-coder:30b' });
    expect(workflow.stages[0]).toMatchObject({ escalate: [{ after: 1, runner: 'claude', model: 'sonnet' }] });
    expect(workflow.ollamaUrl).toBe('http://localhost:11434');
  });

  it('rejects an ollama persona without a model', () => {
    fixture.write('factory.yaml', WORKFLOW);
    fixture.write('personas/planner.yaml', `${PLANNER}runner: ollama\n`);

    expect(fixture.configError().issues).toContainEqual(
      expect.objectContaining({ file: '.factory/personas/planner.yaml', path: 'model' })
    );
  });

  it.each([
    { name: 'ollama without a model', step: '{ after: 1, runner: ollama }', path: 'stages.0.escalate.0.model' },
    {
      name: 'an effort for a runner without the flag',
      step: '{ after: 1, runner: agy, effort: low }',
      path: 'stages.0.escalate.0.effort',
    },
  ])('rejects an escalate step with $name', ({ step, path: issue }) => {
    fixture.write(
      'factory.yaml',
      WORKFLOW.replace('persona: planner\n', `persona: planner\n    escalate: [${step}]\n`)
    );

    fixture.write('personas/planner.yaml', PLANNER);

    expect(fixture.configError().issues.map(problem => problem.path)).toEqual([issue]);
  });

  it('rejects an escalate step to agy for a persona without tools', () => {
    fixture.write(
      'factory.yaml',
      WORKFLOW.replace('persona: planner\n', 'persona: planner\n    escalate: [{ after: 1, runner: agy }]\n')
    );

    fixture.write('personas/planner.yaml', `${PLANNER}permissions: none\n`);

    expect(fixture.configError().issues).toEqual([
      { file: '.factory/factory.yaml', path: 'stages.0.escalate.0.runner', message: NO_TOOLS_RUNNER_RULE },
    ]);
  });

  it.each([
    { runner: 'claude', model: 'sonnet' },
    { runner: 'ollama', model: 'qwen3-coder:30b' },
  ])('loads a $runner persona without tools', ({ runner, model }) => {
    fixture.write('factory.yaml', WORKFLOW);
    fixture.write('personas/planner.yaml', `${PLANNER}permissions: none\nrunner: ${runner}\nmodel: ${model}\n`);

    expect(loadFactoryConfig(fixture.paths).personas.get('planner')).toMatchObject({ permissions: 'none', runner });
  });

  it.each([
    { name: 'on agy', extra: 'runner: agy', path: 'runner' },
    { name: 'that must write a file', extra: 'writes: [plan.md]', path: 'permissions' },
    { name: 'with allowed tools', extra: 'allowedTools: [WebFetch]', path: 'permissions' },
  ])('rejects permissions: none for a persona $name', ({ extra, path: issue }) => {
    fixture.write('factory.yaml', WORKFLOW);
    fixture.write('personas/planner.yaml', `${PLANNER}permissions: none\n${extra}\n`);

    expect(fixture.configError().issues).toContainEqual({
      file: '.factory/personas/planner.yaml',
      path: issue,
      message: stringContaining('permissions: none'),
    });
  });

  it('rejects an ollamaUrl that is not http', () => {
    fixture.write('factory.yaml', `${WORKFLOW}ollamaUrl: localhost:11434\n`);
    fixture.write('personas/planner.yaml', PLANNER);

    expect(fixture.configError().issues.map(problem => problem.path)).toEqual(['ollamaUrl']);
  });

  it('rejects a skipUnless signal that is not upper snake case', () => {
    fixture.write(
      'factory.yaml',
      `${WORKFLOW}  - name: later\n    description: Later\n    run: echo\n    skipUnless: { stage: plan, signal: findings }\n`
    );

    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.message).toContain('stages.2.skipUnless.signal');
  });

  it.each([
    { name: 'turns TUI mouse mode on when tui is absent', yaml: '', mouse: true },
    { name: 'reads tui.mouse false', yaml: 'tui:\n  mouse: false\n', mouse: false },
    { name: 'keeps the mouse default for an empty tui', yaml: 'tui: {}\n', mouse: true },
  ])('$name', ({ yaml, mouse }) => {
    fixture.write('factory.yaml', WORKFLOW + yaml);
    fixture.write('personas/planner.yaml', PLANNER);

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.tui.mouse).toBe(mouse);
  });

  it.each([
    { name: 'leaves powerline arrows off when tui is absent', yaml: '', powerline: false },
    { name: 'leaves powerline arrows off for an empty tui', yaml: 'tui: {}\n', powerline: false },
    {
      name: 'leaves powerline arrows off when only tui.mouse is set',
      yaml: 'tui:\n  mouse: false\n',
      powerline: false,
    },
    { name: 'reads tui.powerline true', yaml: 'tui:\n  powerline: true\n', powerline: true },
  ])('$name', ({ yaml, powerline }) => {
    fixture.write('factory.yaml', WORKFLOW + yaml);
    fixture.write('personas/planner.yaml', PLANNER);

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.tui.powerline).toBe(powerline);
  });

  it('rejects a tui.powerline that is not a boolean', () => {
    fixture.write('factory.yaml', `${WORKFLOW}tui:\n  powerline: sometimes\n`);
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues).toContainEqual(
      expect.objectContaining({ file: '.factory/factory.yaml', path: 'tui.powerline' })
    );
  });

  it.each([
    { name: 'starts the web dashboard when tui is absent', yaml: '', web: true },
    { name: 'starts the web dashboard for an empty tui', yaml: 'tui: {}\n', web: true },
    { name: 'reads tui.web false', yaml: 'tui:\n  web: false\n', web: false },
  ])('$name', ({ yaml, web }) => {
    fixture.write('factory.yaml', `${WORKFLOW}${yaml}`);
    fixture.write('personas/planner.yaml', PLANNER);

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.tui.web).toBe(web);
  });

  it('rejects a tui.web that is not a boolean', () => {
    fixture.write('factory.yaml', `${WORKFLOW}tui:\n  web: sometimes\n`);
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues).toContainEqual(expect.objectContaining({ file: '.factory/factory.yaml', path: 'tui.web' }));
  });

  it.each([
    { name: 'runs claude /factory in the control tab for an empty tui', yaml: 'tui: {}\n', command: 'claude' },
    { name: 'reads tui.control.command', yaml: 'tui:\n  control:\n    command: myclaude\n', command: 'myclaude' },
  ])('$name', ({ yaml, command }) => {
    fixture.write('factory.yaml', WORKFLOW + yaml);
    fixture.write('personas/planner.yaml', PLANNER);

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.tui.control).toEqual({ command, args: ['/factory'] });
  });

  it('rejects an empty tui.control.command', () => {
    fixture.write('factory.yaml', `${WORKFLOW}tui:\n  control:\n    command: ''\n`);
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues).toContainEqual(
      expect.objectContaining({ file: '.factory/factory.yaml', path: 'tui.control.command' })
    );
  });

  it.each([
    { name: 'truecolor without tui', yaml: '', palette: 'truecolor' },
    { name: 'truecolor for an empty tui', yaml: 'tui: {}\n', palette: 'truecolor' },
    { name: 'truecolor when only tui.mouse is set', yaml: 'tui:\n  mouse: false\n', palette: 'truecolor' },
    { name: 'terminal when set', yaml: 'tui:\n  palette: terminal\n', palette: 'terminal' },
  ])('reads tui.palette: $name', ({ yaml, palette }) => {
    fixture.write('factory.yaml', WORKFLOW + yaml);
    fixture.write('personas/planner.yaml', PLANNER);

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.tui.palette).toBe(palette);
  });

  it('rejects an unknown tui.palette and names the valid values', () => {
    fixture.write('factory.yaml', `${WORKFLOW}tui:\n  palette: neon\n`);
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues).toHaveLength(1);
    expect(error.issues[0]).toMatchObject({ file: '.factory/factory.yaml', path: 'tui.palette' });
    expect(error.issues[0]?.message).toMatch(/truecolor.*terminal/);
  });

  it('rejects an unknown tui key', () => {
    fixture.write('factory.yaml', `${WORKFLOW}tui:\n  colours: dark\n`);
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues).toContainEqual(expect.objectContaining({ file: '.factory/factory.yaml', path: 'tui' }));
  });

  it('reads briefPersona, which is absent by default', () => {
    fixture.write('factory.yaml', WORKFLOW);
    fixture.write('personas/planner.yaml', PLANNER);
    expect(loadFactoryConfig(fixture.paths).workflow.briefPersona).toBeUndefined();

    fixture.write('factory.yaml', `briefPersona: planner\n${WORKFLOW}`);
    expect(loadFactoryConfig(fixture.paths).workflow.briefPersona).toBe('planner');
  });

  it('reads layoutPersona, which is absent by default', () => {
    fixture.write('factory.yaml', WORKFLOW);
    fixture.write('personas/planner.yaml', PLANNER);
    expect(loadFactoryConfig(fixture.paths).workflow.layoutPersona).toBeUndefined();

    fixture.write('factory.yaml', `layoutPersona: planner\n${WORKFLOW}`);
    expect(loadFactoryConfig(fixture.paths).workflow.layoutPersona).toBe('planner');
  });

  describe('pathRules', () => {
    function writeRules(rules: string, flag = ', enforcesPathRules: true'): void {
      const stages = `stages:\n  - { name: ship, description: Ship it, run: 'true'${flag} }\n`;
      fixture.write('factory.yaml', `pathRules: ${rules}\n${stages}`);
    }

    it('loads the rules and the stage that enforces them', () => {
      writeRules("{ needs-human: ['.github/**'] }");

      const { pathRules, stages } = loadFactoryConfig(fixture.paths).workflow;

      expect(pathRules).toEqual({ 'needs-human': ['.github/**'] });
      expect(stages.map(enforcesPathRules)).toEqual([true]);
    });

    it('has no rules and no enforcing stage without the keys', () => {
      fixture.write('factory.yaml', "stages:\n  - { name: ship, description: Ship it, run: 'true' }\n");

      const { pathRules, stages } = loadFactoryConfig(fixture.paths).workflow;

      expect(pathRules).toBeUndefined();
      expect(stages.map(enforcesPathRules)).toEqual([false]);
    });

    it('rejects an unknown level and names it', () => {
      writeRules("{ blocked: ['.github/**'] }");

      expect(fixture.configError().message).toMatch(/factory\.yaml pathRules: .*"blocked"/);
    });

    it('rejects a level that is not a list', () => {
      writeRules('{ needs-human: migrations }');

      expect(fixture.configError().message).toContain('factory.yaml pathRules.needs-human: ');
    });

    it('rejects rules that no stage enforces', () => {
      writeRules('{ needs-human: [migrations] }', '');

      expect(fixture.configError().issues).toMatchObject([
        { path: 'pathRules', message: stringContaining('enforcesPathRules: true') },
      ]);
    });

    it('accepts an empty list that no stage enforces', () => {
      writeRules('{ needs-human: [] }', '');

      expect(loadFactoryConfig(fixture.paths).workflow.pathRules).toEqual({ 'needs-human': [] });
    });
  });

  describe('riskPolicy and gateByRisk', () => {
    const CI = 'name: ci, description: Watch CI, run: "true"';

    function writeWorkflow(input: { policy?: string; ci: string }): void {
      const policy = input.policy === undefined ? '' : `riskPolicy: ${input.policy}\n`;
      fixture.write('factory.yaml', `${policy}stages:\n  - { ${input.ci} }\n`);
    }

    it('loads a policy over the defaults and the stage flag', () => {
      writeWorkflow({ policy: '{ high: auto, everyTaskAuto: true }', ci: `${CI}, gate: human, gateByRisk: true` });

      const { workflow } = loadFactoryConfig(fixture.paths);

      expect(workflow.riskPolicy).toEqual({
        low: 'auto',
        medium: 'human',
        high: 'auto',
        unscored: 'human',
        everyTaskAuto: true,
      });

      expect(workflow.stages[0]).toMatchObject({ gateByRisk: true });
    });

    it('leaves riskPolicy undefined when the file has none', () => {
      writeWorkflow({ ci: CI });

      expect(loadFactoryConfig(fixture.paths).workflow.riskPolicy).toBeUndefined();
    });

    it.each([
      { problem: 'an unknown tier', policy: '{ extreme: auto }', ci: CI, path: 'riskPolicy', message: 'extreme' },
      { problem: 'an unknown gate', policy: '{ low: maybe }', ci: CI, path: 'riskPolicy.low', message: 'auto' },
      {
        problem: 'gateByRisk on an auto gate',
        ci: `${CI}, gateByRisk: true`,
        path: 'stages.0.gateByRisk',
        message: 'gateByRisk needs gate: human',
      },
      {
        problem: 'gateByRisk on an if-needed gate',
        ci: `${CI}, gate: if-needed, gateByRisk: true`,
        path: 'stages.0.gateByRisk',
        message: 'gateByRisk needs gate: human',
      },
    ])('rejects $problem and names the key', ({ policy, ci, path: issuePath, message }) => {
      writeWorkflow({ policy, ci });

      const { issues } = fixture.configError();

      expect(issues).toEqual([{ file: '.factory/factory.yaml', path: issuePath, message: stringContaining(message) }]);
    });

    it.each([
      { key: 'sizeCap', fields: 'sizeCap: { file: plan.md, maxLines: 400 }' },
      { key: 'beforeGate', fields: 'beforeGate: { run: "true" }' },
      { key: 'proposesSplit', fields: 'proposesSplit: true' },
    ])('rejects gateByRisk with $key', ({ key, fields }) => {
      fixture.write(
        'factory.yaml',
        `stages:\n  - { name: plan, description: Plan it, persona: planner, gate: human, gateByRisk: true, ${fields} }\n`
      );

      fixture.write('personas/planner.yaml', `${PLANNER}writes: [plan.md]\n`);

      const { issues } = fixture.configError();

      expect(issues).toContainEqual({
        file: '.factory/factory.yaml',
        path: `stages.0.${key}`,
        message: stringContaining('gateByRisk'),
      });
    });
  });
});

describe('parsePathRules', () => {
  const file = 'main:.factory/factory.yaml';

  it('reads the rules and ignores every other key', () => {
    const text = 'keyOfAnotherVersion: 1\npathRules: { needs-human: [migrations] }\n';

    expect(parsePathRules({ file, text })).toEqual({ 'needs-human': ['migrations'] });
  });

  it('returns undefined when the file has no rules', () => {
    expect(parsePathRules({ file, text: 'stages: []\n' })).toBeUndefined();
  });

  it.each(['pathRules: { needs-human: migrations }', 'pathRules: [', ''])(
    'throws and names the file for "%s"',
    text => {
      const parse = (): unknown => parsePathRules({ file, text });

      expect(parse).toThrow(FactoryConfigError);
      expect(parse).toThrow(file);
    }
  );
});
