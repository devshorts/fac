import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Gate, Persona, Stage } from './schema.js';

import { FactoryError } from '../engine/errors.js';
import { FactoryPaths } from '../paths/factory-paths.js';
import { stringContaining } from '../testing/asymmetric-matchers.js';
import { requiredValue } from '../testing/required-value.js';
import { ShippedConfig } from '../testing/shipped-config.js';
import { initFactory, packageDefaultsDir } from './init.js';
import { FactoryConfigError, loadFactoryConfig } from './loader.js';

const PACKAGE_ROOT = path.dirname(packageDefaultsDir());

const SHIPPED_GATES: Record<string, Gate> = {
  intake: 'auto',
  plan: 'if-needed',
  'plan-review': 'auto',
  synthesize: 'if-needed',
  design: 'if-needed',
  build: 'auto',
  structure: 'auto',
  review: 'auto',
  pr: 'auto',
  ci: 'human',
  merge: 'auto',
  deploy: 'auto',
  cleanup: 'auto',
};

const DESIGNER_PROMPT_PHRASES = [
  'NEEDS_HUMAN: YES for case 3: new or changed screens, layout, interaction, or key bindings',
  'Changed strings, notes, log lines, error messages, CLI help text, command output wording, and README or docs copy alone end with NEEDS_HUMAN: NO',
  'List every changed string for the record',
  'design/<name>.dc.html',
  'design/canvas.json',
  'design-ref/',
  'artifact.boards',
  'kebab-case',
  'never say an artifact was published',
  'a decisions board',
  'Its first line is exactly: Boards: design/',
  'The first item is always "1. Review the boards in design/"',
  '(board: <name>)',
] as const;

const PLANNER_SPLIT_PHRASES = [
  'Before you finish the plan, estimate',
  '## Estimate',
  '## Parts',
  'never ask a person',
  'One, when it adds no more than about 600 lines',
  'Two, when it adds more',
  'Never more than three',
  'this task is a part of another: it is already split',
  'the parts merge one after another, in order',
  'nothing a user can reach is half built',
  'Write part-2.md, and part-3.md when there are three',
  'End with `NEEDS_HUMAN: NO`',
] as const;

const STRUCTURE_PROMPT_PHRASES = [
  'Read CLAUDE.md, AGENTS.md and every file in .factory/context first',
  "Do not report code that already follows the repo's conventions",
  'git diff <FAC_BASE_REF>...HEAD',
  'Duplication:',
  'Leaking abstractions:',
  'Single responsibility:',
  'Generics and types:',
  'Organization:',
  'Cleanliness:',
  'severity (high, medium or low), file:line, the problem, the concrete fix, and the existing code to reuse',
  'Medium and low findings never fail the stage',
  'VERDICT: FAIL when any high finding is open',
  'VERDICT: PASS otherwise',
  'If structure.md already exists, this is a re-run',
  'Do not edit code',
] as const;

const ONBOARDER_PROMPT_PHRASES = [
  'Testing setup -> builder, reviewer',
  'Checks -> builder, reviewer, `check`',
  'Review standards -> reviewer, builder, planner',
  'Architecture and contracts -> planner, plan-critic, builder',
  'UI -> designer, copy-pass, `designStage`',
  'CI -> ci-shepherd',
  'Deploy -> `deploy`',
  'Setup -> `setup`',
  'holding the facts the routing table above sends to it',
  'Deploy facts set the `deploy` value; fac never runs the deploy command during onboarding',
  'cites the source file',
  'no file trees',
  'gate.json',
  'Questions with ids `setup`, `check` and `deploy`, always',
  'The summary lists, for each persona that gets a .local.md draft, the facts routed to it',
] as const;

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

  it('rejects an unknown tui key', () => {
    fixture.write('factory.yaml', `${WORKFLOW}tui:\n  colours: dark\n`);
    fixture.write('personas/planner.yaml', PLANNER);

    const error = fixture.configError();

    expect(error.issues).toContainEqual(expect.objectContaining({ file: '.factory/factory.yaml', path: 'tui' }));
  });

  it('loads the shipped defaults with a description on every stage and persona', () => {
    initFactory(fixture.paths, { force: false });

    const config = loadFactoryConfig(fixture.paths);

    expect(config.workflow.stages.map(stage => stage.name)).toEqual([
      'intake',
      'plan',
      'plan-review',
      'synthesize',
      'design',
      'build',
      'structure',
      'review',
      'pr',
      'ci',
      'merge',
      'deploy',
      'cleanup',
    ]);

    expect([...config.personas.keys()].sort()).toEqual([
      'builder',
      'ci-shepherd',
      'copy-pass',
      'designer',
      'intake',
      'onboarder',
      'plan-critic',
      'planner',
      'reviewer',
      'structure-reviewer',
      'synthesizer',
    ]);

    for (const described of [...config.workflow.stages, ...config.personas.values()]) {
      expect(described.description.trim().length).toBeGreaterThan(10);
    }
    expect(config.workflow.vars.deploy).toContain('Set vars.deploy');
    expect(config.workflow.vars.check).toBe('');
    expect(config.workflow.setup).toBeUndefined();
    expect(config.contextDocs).toEqual([]);
  });

  it('ships persona settings the default workflow depends on', () => {
    initFactory(fixture.paths, { force: false });

    const { personas } = loadFactoryConfig(fixture.paths);

    expect(personas.get('plan-critic')).toMatchObject({
      runner: 'agy',
      model: 'gemini-4-hydrogen-high',
      captureTo: 'plan-review.md',
    });

    expect(personas.get('copy-pass')).toMatchObject({ runner: 'agy', captureTo: 'copy-review.md' });
    expect(personas.get('builder')).toMatchObject({ permissions: 'full' });
    expect(personas.get('builder')?.reads).toContain('structure.md');

    expect(personas.get('structure-reviewer')).toMatchObject({
      runner: 'claude',
      permissions: 'task-files',
      verdict: true,
      writes: ['structure.md'],
    });

    expect(personas.get('reviewer')).toMatchObject({ verdict: true, writes: ['review.md', 'pr-description.md'] });
    expect(personas.get('ci-shepherd')).toMatchObject({ permissions: 'full', verdict: true });
    expect(personas.get('synthesizer')?.writes).toEqual(['plan.md', 'questions.md']);
    expect(personas.get('designer')?.writes).toEqual(['design.md']);
  });

  it('ships gate-question instructions for the synthesizer and designer', () => {
    initFactory(fixture.paths, { force: false });

    const { personas } = loadFactoryConfig(fixture.paths);

    for (const name of ['synthesizer', 'designer']) {
      expect(personas.get(name)?.prompt, `${name} prompt`).toContain('gate.json');
    }
  });

  it('ships a reviewer prompt that runs vars.check and fails on a failing or refused check', () => {
    initFactory(fixture.paths, { force: false });

    const prompt = loadFactoryConfig(fixture.paths).personas.get('reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('run the literal FAC_VAR_CHECK value in the worktree');
    expect(prompt).toContain('record a high finding that names the failing command and quotes the failing output');
    expect(prompt).toContain('end with `VERDICT: FAIL`');

    expect(prompt).toContain(
      'If the tool permissions refuse the command, record a high finding that says the check could not run'
    );

    expect(prompt).toContain('When FAC_VAR_CHECK is empty or absent, judge the checks from the diff');
  });

  it('ships a reviewer prompt that fails only on high findings', () => {
    const prompt = ShippedConfig.load().personas.get('reviewer')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain(
      'high wrong behavior, data loss, a security hole, an unmet acceptance criterion, or checks that fail or could not run; ' +
        'an acceptance criterion without a test is unmet'
    );

    expect(prompt).toContain(
      'medium a real defect that will bite later, a missing test for behavior outside the acceptance criteria,'
    );

    expect(prompt).toContain('Medium and low findings never fail the stage');
    expect(prompt).toContain('VERDICT: FAIL when any high finding is open');
    expect(prompt).toContain('VERDICT: PASS otherwise');
  });

  it.each(['reviewer', 'structure-reviewer'])('ships no text that says a medium finding fails the %s stage', name => {
    const { personas, workflow } = ShippedConfig.load();
    const persona = personas.get(name);
    const stage = workflow.stages.find(candidate => 'persona' in candidate && candidate.persona === name);

    for (const text of [persona?.prompt, persona?.description, stage?.description]) {
      expect(text).toContain('high finding');
      expect(text).not.toMatch(/high or medium/);
    }
  });

  it('ships a reviewer that lists the open medium findings of both reviews in followups.md', () => {
    const reviewer = ShippedConfig.load().personas.get('reviewer');
    const prompt = reviewer?.prompt.replace(/\s+/g, ' ');

    expect(reviewer?.reads).toContain('structure.md');

    for (const phrase of [
      'write followups.md in the task folder with every open medium finding from structure.md and review.md',
      'file:line, the problem and the fix',
      'When there are none, do not create the file',
      'If followups.md exists from an earlier run, rewrite it to the findings open now, or to empty content when none remain',
    ]) {
      expect(prompt).toContain(phrase);
    }
  });

  it('declares followups.md in no persona, so a review without medium findings passes', () => {
    const writers = [...ShippedConfig.load().personas.values()].filter(persona =>
      persona.writes.includes('followups.md')
    );

    expect(writers).toEqual([]);
  });

  it('declares stage sizes in the shipped workflow', () => {
    initFactory(fixture.paths, { force: false });

    const { stages } = loadFactoryConfig(fixture.paths).workflow;

    const sized = Object.fromEntries(stages.map(stage => [stage.name, stage.sizes]));

    expect(sized).toEqual({
      intake: undefined,
      plan: ['medium', 'large'],
      'plan-review': ['large'],
      synthesize: ['large'],
      design: ['large'],
      build: undefined,
      structure: ['medium', 'large'],
      review: undefined,
      pr: undefined,
      ci: undefined,
      merge: undefined,
      deploy: undefined,
      cleanup: undefined,
    });

    expect(stages.find(stage => stage.name === 'plan')?.gate).toBe('if-needed');

    expect(stages.find(stage => stage.name === 'synthesize')?.skipUnless).toEqual({
      stage: 'plan-review',
      signal: 'FINDINGS',
    });
  });

  it('ships structure and review stages after build that each fail back to build once', () => {
    initFactory(fixture.paths, { force: false });

    const { stages } = loadFactoryConfig(fixture.paths).workflow;
    const indexOf = (name: string) => stages.findIndex(stage => stage.name === name);

    expect(indexOf('structure')).toBe(indexOf('build') + 1);
    expect(indexOf('structure')).toBe(indexOf('review') - 1);
    expect(stages[indexOf('structure')]).toMatchObject({ persona: 'structure-reviewer', onFail: 'build', maxLoops: 1 });
    expect(stages[indexOf('review')]).toMatchObject({ persona: 'reviewer', onFail: 'build', maxLoops: 1 });
  });

  it('ships a structure-reviewer prompt with the six checks, finding format and verdict rule', () => {
    initFactory(fixture.paths, { force: false });

    const prompt = loadFactoryConfig(fixture.paths).personas.get('structure-reviewer')?.prompt.replace(/\s+/g, ' ');

    for (const phrase of STRUCTURE_PROMPT_PHRASES) {
      expect(prompt).toContain(phrase);
    }
    expect(prompt).not.toContain('$FAC_BASE_REF');
  });

  it('ships size, findings and no-plan instructions', () => {
    initFactory(fixture.paths, { force: false });

    const { personas } = loadFactoryConfig(fixture.paths);

    expect(personas.get('intake')?.prompt).toContain('SIZE: SMALL');
    const intakePrompt = personas.get('intake')?.prompt.replace(/\s+/g, ' ');
    expect(intakePrompt).not.toContain('or UI work');
    expect(intakePrompt).toContain('when unsure between two sizes, pick the smaller');
    expect(personas.get('plan-critic')?.prompt).toContain('FINDINGS: YES');

    for (const name of ['builder', 'reviewer']) {
      expect(personas.get(name)?.prompt.replace(/\s+/g, ' '), `${name} prompt`).toContain(
        'When plan.md does not exist'
      );
    }
  });

  it.each(['planner', 'intake'])('ships the same change limit in the %s prompt', name => {
    initFactory(fixture.paths, { force: false });

    const prompt = loadFactoryConfig(fixture.paths).personas.get(name)?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('about 600 lines of production code');
    expect(prompt).toContain('every changed file except specs and test fixtures');
  });

  it('ships a planner prompt that estimates the change and splits it into ordered parts without asking', () => {
    initFactory(fixture.paths, { force: false });

    const prompt = loadFactoryConfig(fixture.paths).personas.get('planner')?.prompt.replace(/\s+/g, ' ');

    for (const phrase of PLANNER_SPLIT_PHRASES) {
      expect(prompt).toContain(phrase);
    }
  });

  it.each(['designer', 'builder', 'reviewer', 'plan-critic'])(
    'ships a %s prompt that keeps to part 1 of a split task',
    name => {
      const prompt = ShippedConfig.load().personas.get(name)?.prompt.replace(/\s+/g, ' ');

      expect(prompt).toContain('When plan.md has a Parts section');
    }
  );

  it('runs the routine personas on sonnet and leaves the builder and reviewer on the account default', () => {
    const { personas } = ShippedConfig.load();
    const model = (name: string) => personas.get(name)?.model;

    expect(['intake', 'synthesizer', 'structure-reviewer', 'ci-shepherd'].map(model)).toEqual([
      'sonnet',
      'sonnet',
      'sonnet',
      'sonnet',
    ]);

    expect(model('planner')).toBe('opus');
    expect(['builder', 'reviewer'].map(model)).toEqual([undefined, undefined]);
  });

  it('ships maxCycles 2 and claude agents without extensions', () => {
    expect(ShippedConfig.load().workflow).toMatchObject({ maxCycles: 2, claudeExtensions: false });
  });

  it('rejects maxCycles below 1', () => {
    fixture.write('factory.yaml', `maxCycles: 0\n${WORKFLOW}`);

    expect(() => loadFactoryConfig(fixture.paths)).toThrow(/maxCycles/);
  });

  it('ships an intake prompt that marks a request past the limit large', () => {
    initFactory(fixture.paths, { force: false });

    const prompt = loadFactoryConfig(fixture.paths).personas.get('intake')?.prompt.replace(/\s+/g, ' ');

    expect(prompt).toContain('A request that clearly passes the limit is large');
  });

  it('ships a pr stage that builds the body with fac pr-body', () => {
    initFactory(fixture.paths, { force: false });

    const pr = loadFactoryConfig(fixture.paths).workflow.stages.find(stage => stage.name === 'pr');
    const run = pr !== undefined && 'run' in pr ? pr.run : '';

    expect(run).toContain('pr-body "$FAC_TASK_ID"');
    expect(run).toContain('--body-file "$body"');
    expect(run).not.toContain('plan.md');
  });

  it('ships a ci gateNote naming the PR and base branch', () => {
    initFactory(fixture.paths, { force: false });

    const ci = loadFactoryConfig(fixture.paths).workflow.stages.find(stage => stage.name === 'ci');

    expect(ci?.gateNote).toContain('${FAC_PR_NUMBER}');
    expect(ci?.gateNote).toContain('${FAC_BASE_BRANCH}');
  });

  it('ships pr and merge stages that fail back to build', () => {
    initFactory(fixture.paths, { force: false });

    const { stages } = loadFactoryConfig(fixture.paths).workflow;

    expect(stages.find(stage => stage.name === 'pr')).toMatchObject({ onFail: 'build', maxLoops: 1, conflictLoops: 2 });

    expect(stages.find(stage => stage.name === 'merge')).toMatchObject({
      onFail: 'build',
      maxLoops: 1,
      conflictLoops: 2,
    });
  });

  it('ships a pr stage that rebases onto the base branch before pushing', () => {
    initFactory(fixture.paths, { force: false });

    const pr = loadFactoryConfig(fixture.paths).workflow.stages.find(stage => stage.name === 'pr');
    const run = pr !== undefined && 'run' in pr ? pr.run : '';

    const fetchAt = run.indexOf('git fetch origin "$FAC_BASE_BRANCH"');
    const rebaseAt = run.indexOf('git rebase "origin/$FAC_BASE_BRANCH"');
    const pushAt = run.indexOf('git push --force-with-lease');
    expect(fetchAt).toBeGreaterThanOrEqual(0);
    expect(rebaseAt).toBeGreaterThan(fetchAt);
    expect(pushAt).toBeGreaterThan(rebaseAt);
  });

  it('ships a workflow that waits for a person between green CI and merge', () => {
    initFactory(fixture.paths, { force: false });

    const { stages } = loadFactoryConfig(fixture.paths).workflow;
    const gates = Object.fromEntries(stages.map(stage => [stage.name, stage.gate]));
    const ciIndex = stages.findIndex(stage => stage.name === 'ci');
    const mergeIndex = stages.findIndex(stage => stage.name === 'merge');
    const rawWorkflow = fs.readFileSync(path.join(packageDefaultsDir(), 'factory.yaml'), 'utf8');

    expect(gates).toEqual(SHIPPED_GATES);
    expect(mergeIndex).toBe(ciIndex + 1);
    expect(rawWorkflow).toContain("To merge automatically, set the ci stage's gate to `auto`");
  });

  it('ships a designer prompt that drafts boards and never publishes', () => {
    initFactory(fixture.paths, { force: false });

    const designer = requiredValue(loadFactoryConfig(fixture.paths).personas.get('designer'), 'designer persona');
    const prompt = designer.prompt.replace(/\s+/g, ' ');

    for (const phrase of DESIGNER_PROMPT_PHRASES) {
      expect(prompt).toContain(phrase);
    }
    expect(prompt).not.toMatch(/mcp__claude-artifacts|publish_version|Publishing the artifact/);
    expect(designer.allowedTools).toEqual([]);
  });

  it('ships an onboarder prompt with the concern routing, citation rule and gate summary', () => {
    initFactory(fixture.paths, { force: false });

    const onboarder = requiredValue(loadFactoryConfig(fixture.paths).personas.get('onboarder'), 'onboarder persona');
    const prompt = onboarder.prompt.replace(/\s+/g, ' ');

    for (const phrase of ONBOARDER_PROMPT_PHRASES) {
      expect(prompt).toContain(phrase);
    }
  });
});

describe('shipped factory files', () => {
  it('documents vars.check in the shipped factory.yaml', () => {
    const text = fs.readFileSync(path.join(packageDefaultsDir(), 'factory.yaml'), 'utf8');

    expect(text).toMatch(/#[^\n]*check command[^\n]*\n(\s*#[^\n]*\n)*\s*check: ''/);
  });

  it('documents gateNote in the shipped factory.yaml', () => {
    const text = fs.readFileSync(path.join(packageDefaultsDir(), 'factory.yaml'), 'utf8');
    const header = text.slice(0, text.search(/^[^#\s]/m));

    expect(header).toContain('gateNote');
    expect(header).toContain('FAC_PR_NUMBER');
  });

  it('tells the skill to show task.note at a gate', () => {
    const skill = fs.readFileSync(path.join(PACKAGE_ROOT, 'skill', 'SKILL.md'), 'utf8');
    const start = skill.indexOf('## Present a gate');
    const leadIn = skill.slice(start, skill.indexOf('**It has questions.**', start));

    expect(start).toBeGreaterThanOrEqual(0);
    expect(leadIn).toContain('task.note');
  });

  it('tells the skill to start onboarding when asked to set up fac', () => {
    const skill = fs.readFileSync(path.join(PACKAGE_ROOT, 'skill', 'SKILL.md'), 'utf8');
    const start = skill.indexOf('## Set up fac in a repo');
    const section = skill.slice(start, skill.indexOf('\n## ', start + 1));

    expect(start).toBeGreaterThanOrEqual(0);

    for (const phrase of [
      'set up fac here',
      'fac init --onboard',
      'fac onboard',
      'fac questions <id>',
      'Present a gate',
    ]) {
      expect(section).toContain(phrase);
    }
  });

  it('starts the README Quick start with fac init --onboard', () => {
    const readme = fs.readFileSync(path.join(PACKAGE_ROOT, 'README.md'), 'utf8');
    const quickStart = readme.slice(readme.indexOf('## Quick start'));
    const [, block = '', prose = ''] = /```sh\n([\s\S]*?)```\n([\s\S]*?)\n## /.exec(quickStart) ?? [];
    const firstFacLine = block.split('\n').find(line => line.startsWith('fac '));

    expect(firstFacLine).toMatch(/^fac init --onboard/);
    expect(prose).toContain('.factory/');
    expect(prose).toContain('approve');
  });

  it.each([packageDefaultsDir(), path.join(PACKAGE_ROOT, '.factory')])(
    'documents maxParallel in %s/factory.yaml',
    dir => {
      const text = fs.readFileSync(path.join(dir, 'factory.yaml'), 'utf8');

      expect(text).toContain(
        '# maxParallel: how many agents may work at once; fac starts queued tasks up to this cap (default 3).'
      );

      expect(text).toMatch(/^maxParallel: [1-9]\d*$/m);
    }
  );

  it('ships maxParallel 3', () => {
    expect(ShippedConfig.load().workflow.maxParallel).toBe(3);
  });

  it("sets this repo's vars.check to its check and build commands", () => {
    const config = loadFactoryConfig(new FactoryPaths(PACKAGE_ROOT));

    expect(config.workflow.vars.check).toBe('pnpm check && pnpm build');
  });

  it("keeps merge automatic in this repo's own workflow", () => {
    const { stages } = loadFactoryConfig(new FactoryPaths(PACKAGE_ROOT)).workflow;

    expect(stages.find(stage => stage.name === 'ci')?.gate).toBe('auto');
    expect(stages.find(stage => stage.name === 'merge')?.gate).toBe('auto');
  });

  it.each(['reviewer', 'synthesizer', 'designer', 'intake', 'planner', 'builder', 'structure-reviewer', 'onboarder'])(
    "keeps this repo's %s persona identical to the shipped default",
    name => {
      const shipped = fs.readFileSync(path.join(packageDefaultsDir(), 'personas', `${name}.yaml`), 'utf8');
      const local = fs.readFileSync(path.join(PACKAGE_ROOT, '.factory', 'personas', `${name}.yaml`), 'utf8');

      expect(local).toBe(shipped);
    }
  );

  it("keeps this repo's plan-critic persona equal to the shipped default apart from its runner and model", () => {
    const withoutRunner = (persona: Persona | undefined): Partial<Persona> => ({
      ...persona,
      runner: undefined,
      model: undefined,
    });

    const local = loadFactoryConfig(new FactoryPaths(PACKAGE_ROOT)).personas.get('plan-critic');
    const shipped = ShippedConfig.load().personas.get('plan-critic');

    expect(local).toBeDefined();
    expect(withoutRunner(local)).toEqual(withoutRunner(shipped));
  });

  it("keeps this repo's stages identical to the shipped default apart from the ci gate", () => {
    const withoutCiGate = (stages: readonly Stage[]): Stage[] =>
      stages.map(stage => (stage.name === 'ci' ? { ...stage, gate: 'auto' } : stage));

    const local = loadFactoryConfig(new FactoryPaths(PACKAGE_ROOT)).workflow.stages;
    const shipped = ShippedConfig.load().workflow.stages;

    expect(withoutCiGate(local)).toEqual(withoutCiGate(shipped));
  });
});
