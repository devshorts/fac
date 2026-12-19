import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { GraphFixtures } from '../testing/graph-fixtures.js';
import { ShippedConfig } from '../testing/shipped-config.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { blockingFindings, buildFileFlow, FAC_WRITER, type FileFlow, type StageFiles, writersOf } from './file-flow.js';

function shippedFlow(size?: 'large' | 'medium' | 'small'): FileFlow {
  const config = ShippedConfig.load();

  return buildFileFlow({ workflow: config.workflow, personas: config.personas, size });
}

function stageOf(flow: FileFlow, name: string): StageFiles {
  const stage = flow.stages.find(candidate => candidate.stage === name);
  if (stage === undefined) {
    throw new Error(`no stage ${name}`);
  }

  return stage;
}

describe('buildFileFlow on the shipped workflow', () => {
  const flow = shippedFlow();

  it('lists every stage in workflow order', () => {
    expect(flow.size).toBeNull();

    expect(flow.stages.map(stage => stage.stage)).toEqual([
      'intake',
      'plan',
      'plan-review',
      'synthesize',
      'design',
      'build',
      'review',
      'pr',
      'ci',
      'merge',
      'deploy',
      'cleanup',
    ]);
  });

  it.each([
    { stage: 'intake', runner: 'persona', reads: ['brief.md'], writes: ['brief.md'] },
    { stage: 'plan', runner: 'persona', reads: ['brief.md'], writes: ['plan.md'] },
    { stage: 'plan-review', runner: 'persona', reads: ['brief.md', 'plan.md'], writes: ['plan-review.md'] },
    {
      stage: 'synthesize',
      runner: 'persona',
      reads: ['brief.md', 'plan.md', 'plan-review.md'],
      writes: ['plan.md', 'questions.md'],
    },
    {
      stage: 'build',
      runner: 'persona',
      reads: ['brief.md', 'plan.md', 'design.md', 'questions.md', 'review.md', 'structure.md'],
      writes: [],
    },
    {
      stage: 'review',
      runner: 'personas',
      reads: ['brief.md', 'plan.md', 'structure.md', 'design.md', 'review.md', 'pr-description.md'],
      writes: ['structure.md', 'review.md', 'pr-description.md'],
    },
    { stage: 'ci', runner: 'persona', reads: ['plan.md', 'review.md'], writes: ['ci.md'] },
    { stage: 'pr', runner: 'command', reads: [], writes: [] },
    { stage: 'merge', runner: 'command', reads: [], writes: [] },
    { stage: 'deploy', runner: 'command', reads: [], writes: [] },
    { stage: 'cleanup', runner: 'cleanup', reads: [], writes: [] },
  ])('$stage: $runner, reads $reads, writes $writes', ({ stage, runner, reads, writes }) => {
    const files = stageOf(flow, stage);

    expect(files.runner.kind).toBe(runner);
    expect(files.reads).toEqual(reads);
    expect(files.writes).toEqual(writes);
  });

  it('counts captureTo as a write', () => {
    expect(stageOf(flow, 'plan-review').writes).toEqual(['plan-review.md']);
    expect(stageOf(flow, 'ci').writes).toEqual(['ci.md']);
  });

  it('lists the writers and readers of plan.md and brief.md in workflow order', () => {
    const plan = flow.files.find(entry => entry.file === 'plan.md');
    const brief = flow.files.find(entry => entry.file === 'brief.md');

    expect(plan).toEqual({
      file: 'plan.md',
      writtenByFac: false,
      writtenBy: ['plan', 'synthesize'],
      readBy: ['plan-review', 'synthesize', 'design', 'build', 'review', 'ci'],
    });

    expect(brief?.writtenByFac).toBe(true);
    expect(brief?.writtenBy).toEqual(['intake']);
    expect(flow.files[0]?.file).toBe('brief.md');
  });

  it('lists fac first, then the writing stages, as the writers of a fac-written file', () => {
    const brief = flow.files.find(entry => entry.file === 'brief.md');
    const plan = flow.files.find(entry => entry.file === 'plan.md');

    expect(brief === undefined ? [] : writersOf(brief)).toEqual([FAC_WRITER, 'intake']);
    expect(plan === undefined ? [] : writersOf(plan)).toEqual(['plan', 'synthesize']);
  });

  it('reports the review.md and structure.md loop-backs into build, and no self-reads', () => {
    expect(flow.findings.filter(finding => finding.kind === 'loop-back')).toEqual([
      { kind: 'loop-back', file: 'review.md', reader: 'build', from: 'review' },
      { kind: 'loop-back', file: 'structure.md', reader: 'build', from: 'review' },
    ]);
  });

  it('blocks only on ci.md being unread', () => {
    expect(blockingFindings(flow)).toEqual([{ kind: 'unread', file: 'ci.md', writers: ['ci'] }]);
  });

  it('orders per-reader findings before unread ones', () => {
    expect(flow.findings.map(finding => finding.kind)).toEqual(['loop-back', 'loop-back', 'unread']);
  });
});

describe('buildFileFlow with a size', () => {
  it('keeps only the lane stages and leaves the findings unchanged', () => {
    const small = shippedFlow('small');

    expect(small.size).toBe('small');

    expect(small.stages.map(stage => stage.stage)).toEqual([
      'intake',
      'build',
      'review',
      'pr',
      'ci',
      'merge',
      'deploy',
      'cleanup',
    ]);

    expect(small.files.map(entry => entry.file)).not.toContain('plan-review.md');

    expect(small.files.find(entry => entry.file === 'plan.md')).toEqual({
      file: 'plan.md',
      writtenByFac: false,
      writtenBy: [],
      readBy: ['build', 'review', 'ci'],
    });

    expect(small.findings).toEqual(shippedFlow().findings);
  });
});

describe('buildFileFlow on synthetic workflows', () => {
  const { notesOnly, clean } = GraphFixtures.files();

  it.each([
    {
      name: 'notesOnly',
      config: notesOnly,
      findings: [{ kind: 'read-before-write', file: 'notes.md', reader: 'notesy' }],
      files: ['brief.md', 'notes.md'],
    },
    { name: 'clean', config: clean, findings: [], files: ['brief.md', 'x.md'] },
  ])('$name', ({ config, findings, files }) => {
    const flow = buildFileFlow(config);

    expect(flow.findings).toEqual(findings);
    expect(blockingFindings(flow)).toEqual(findings);
    expect(flow.files.map(entry => entry.file)).toEqual(files);
  });

  it('reports a file read only before its later writer as a loop-back from the first later writer', () => {
    const flow = buildFileFlow({
      workflow: { ...clean.workflow, stages: [...clean.workflow.stages].reverse() },
      personas: clean.personas,
    });

    expect(flow.findings).toEqual([{ kind: 'loop-back', file: 'x.md', reader: 'b', from: 'a' }]);
  });

  it('uses a stage reads/writes override in place of the persona lists', () => {
    const flow = buildFileFlow({
      workflow: EngineFixtures.workflow({
        stages: [
          { name: 'a', description: 'Writes y', persona: 'writer', writes: ['y.md'] },
          { name: 'b', description: 'Reads x', persona: 'reader', reads: ['x.md'] },
        ],
      }),
      personas: clean.personas,
    });

    expect(stageOf(flow, 'a').writes).toEqual(['y.md']);
    expect(stageOf(flow, 'b').reads).toEqual(['x.md']);

    expect(flow.findings).toEqual([
      { kind: 'read-before-write', file: 'x.md', reader: 'b' },
      { kind: 'unread', file: 'y.md', writers: ['a'] },
    ]);
  });

  it('unions the files of every persona of a stage', () => {
    const config = new TastingWorkflow({
      personas: { salt: { reads: ['brief.md', 'salt.md'] }, heat: { reads: ['salt.md', 'brief.md', 'heat.md'] } },
    }).config();

    const taste = stageOf(buildFileFlow(config), 'taste');

    expect(taste.reads).toEqual(['brief.md', 'salt.md', 'heat.md']);
    expect(taste.writes).toEqual(['salt.md', 'heat.md', 'sour.md']);
  });

  it('leaves out personas the size excludes', () => {
    const config = new TastingWorkflow({ entries: { salt: { sizes: ['medium', 'large'] } } }).config();

    const small = buildFileFlow({ ...config, size: 'small' });

    expect(stageOf(small, 'taste').writes).toEqual(['heat.md', 'sour.md']);
    expect(small.files.map(entry => entry.file)).not.toContain('salt.md');
    expect(small.findings).toEqual(buildFileFlow(config).findings);
  });

  it('throws on a stage whose persona is not loaded', () => {
    expect(() => buildFileFlow({ workflow: notesOnly.workflow, personas: new Map() })).toThrow(/persona "notesy"/);
  });
});

describe('file-flow module', () => {
  it('imports only the schema, the stage persona resolver, the task brief name and the workflow graph', () => {
    const source = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'file-flow.ts'), 'utf8');

    const imports = [...source.matchAll(/from '([^']+)'/g)].map(match => match[1]);

    expect(new Set(imports)).toEqual(
      new Set([
        '../config/schema.js',
        '../config/personas/stage-persona.js',
        '../tasks/task-brief.js',
        './workflow-graph.js',
      ])
    );
  });
});
