import { XMLParser } from 'fast-xml-parser';
import { SyntaxValidator } from 'fast-xml-validator';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { FileFindingKind, FileFlow } from '../../../graph/file-flow.js';
import type { WorkflowGraph } from '../../../graph/workflow-graph.js';
import type { TaskState } from '../../../tasks/task-state.js';

import { FactoryError } from '../../../engine/errors.js';
import { findingSummary } from '../../../graph/file-flow-labels.js';
import { CapturingCliContext } from '../../../testing/capturing-cli-context.js';
import { DriverHarness } from '../../../testing/driver-harness.js';
import { EngineFixtures } from '../../../testing/engine-fixtures.js';
import { type GraphConfig, GraphFixtures } from '../../../testing/graph-fixtures.js';
import { ShippedConfig } from '../../../testing/shipped-config.js';
import { TastingWorkflow } from '../../../testing/tasting-workflow.js';
import { buildProgram } from '../../program.js';

const harnesses: DriverHarness[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(harnesses.splice(0).map(created => created.dispose()));

  tempDirs.splice(0).forEach(dir => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

/** A temp repo running the workflow and personas `fac init` ships. */
function shipped(): DriverHarness {
  const config = ShippedConfig.load();
  const created = DriverHarness.create({ workflow: config.workflow, personas: [...config.personas.values()] });
  harnesses.push(created);

  return created;
}

/** A temp repo running a synthetic GraphFixtures config. */
function harnessOf(config: GraphConfig): DriverHarness {
  const created = DriverHarness.create({ workflow: config.workflow, personas: [...config.personas.values()] });
  harnesses.push(created);

  return created;
}

function unsized(): DriverHarness {
  const created = DriverHarness.create({
    workflow: {
      stages: [
        { name: 'plan', description: 'Plan', persona: 'planner' },
        { name: 'build', description: 'Build', run: 'make', onFail: 'plan' },
      ],
    },
    personas: [{ name: 'planner', description: 'Plans', prompt: 'You plan.' }],
  });

  harnesses.push(created);

  return created;
}

function tempCwd(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-graph-cwd-'));
  tempDirs.push(dir);

  return dir;
}

async function run(h: DriverHarness, args: string[], options: { cwd?: string } = {}): Promise<CapturingCliContext> {
  const context = new CapturingCliContext(h.app, options);
  await buildProgram(context).parseAsync(['graph', ...args], { from: 'user' });

  return context;
}

async function graphHelp(h: DriverHarness): Promise<string> {
  let text = '';
  const program = buildProgram(new CapturingCliContext(h.app)).configureOutput({ writeOut: chunk => (text += chunk) });
  await program.parseAsync(['help', 'graph'], { from: 'user' });

  return text;
}

function seedLargeTask(h: DriverHarness): string {
  const task = EngineFixtures.task({ ...GraphFixtures.largeTask(), id: h.store.allocateId() });
  h.store.init(task);

  return task.id;
}

function seedUnsizedTask(h: DriverHarness): string {
  const task = EngineFixtures.task({ id: h.store.allocateId(), stage: 'build', status: 'running' });
  h.store.init(task);

  return task.id;
}

function seedOnboardTask(h: DriverHarness): string {
  const task = EngineFixtures.task({
    id: h.store.allocateId(),
    kind: 'onboard',
    stage: 'scan',
    status: 'awaiting_gate',
  });

  h.store.init(task);

  return task.id;
}

function lineOf(text: string, fragment: string): string {
  return text.split('\n').find(line => line.includes(fragment)) ?? '';
}

describe('fac graph', () => {
  it('prints one branch per size with runner and gate', async () => {
    const { output } = await run(shipped(), []);

    expect(output.split('\n')[0]).toBe('workflow: 12 stages, lanes small | medium | large');
    expect(output).toContain('\n\u251c\u2500\u2500 small\n');
    expect(output).toContain('\n\u251c\u2500\u2500 medium\n');
    expect(output).toContain('\n\u2514\u2500\u2500 large\n');

    expect(lineOf(output, '\u251c\u2500\u2500 plan ')).toMatch(
      /planner \(claude[^)]*\)\s+gate if-needed\s+skipped: size small is not in \[medium, large\]/
    );

    expect(output).toContain('if plan-review FINDINGS');
    expect(lineOf(output, '\u251c\u2500\u2500 ci ')).toContain('gate human');
  });

  it('prints loop-backs', async () => {
    const { output } = await run(shipped(), []);

    expect(output).toContain('review \u2500\u2500FAIL\u2500\u2500\u25ba build (max 1)');
    expect(output).toContain('pr \u2500\u2500FAIL\u2500\u2500\u25ba build (max 1)');
    expect(output).toContain('merge \u2500\u2500FAIL\u2500\u2500\u25ba build (max 1)');
  });

  it('prints a single path without sizes', async () => {
    const { output } = await run(unsized(), []);

    expect(output.split('\n')).toEqual([
      'workflow: 2 stages',
      '\u251c\u2500\u2500 plan   planner (claude)  gate auto',
      '\u2514\u2500\u2500 build  command           gate auto',
      '    \u2514\u2500\u2500 build \u2500\u2500FAIL\u2500\u2500\u25ba plan (max 2)',
    ]);
  });

  it('--size small prints only the small branch', async () => {
    const { output } = await run(shipped(), ['--size', 'small']);

    expect(output.split('\n').slice(0, 2)).toEqual(['workflow: 12 stages, lanes small', '\u2514\u2500\u2500 small']);
    expect(output).not.toContain('\u2500\u2500 medium');
    expect(output).not.toContain('\u2500\u2500 large');
  });

  it('--size huge rejects with the valid sizes', async () => {
    await expect(run(shipped(), ['--size', 'huge'])).rejects.toThrow(
      new FactoryError('Unknown size "huge". Valid sizes: small, medium, large.')
    );
  });

  it('--svg writes .factory/workflow.svg under the repo root and prints its path', async () => {
    const h = shipped();

    const { output } = await run(h, ['--svg'], { cwd: tempCwd() });

    const file = path.join(h.repo.root, '.factory', 'workflow.svg');
    expect(output).toBe(file);
    const svg = fs.readFileSync(file, 'utf8');
    expect(SyntaxValidator.validate(svg)).toBe(true);
    expect(Object.keys(new XMLParser().parse(svg) as object)).toEqual(['svg']);
    expect(svg.split('<g class="lane"')).toHaveLength(4);
    expect(svg).toMatch(/<title>ci:[^<]*<\/title>.*class="gate gate-human"/);
  });

  it('--svg <file> writes under the current directory', async () => {
    const cwd = tempCwd();

    const { output } = await run(shipped(), ['--svg', 'out/g.svg', '--size', 'large'], { cwd });

    const file = path.join(cwd, 'out', 'g.svg');
    expect(output).toBe(file);
    expect(fs.readFileSync(file, 'utf8').split('<g class="lane"')).toHaveLength(2);
  });

  it('--svg with a blank file rejects', async () => {
    await expect(run(shipped(), ['--svg', ' '])).rejects.toThrow(
      new FactoryError('--svg needs a file name; omit it to write .factory/workflow.svg.')
    );
  });

  it('--svg with --json rejects', async () => {
    const h = shipped();
    const message = new FactoryError('--svg and --json cannot be combined.');

    await expect(run(h, ['--svg', '--json'])).rejects.toThrow(message);
    await expect(run(h, ['--svg', 'out/g.svg', '--json'])).rejects.toThrow(message);
    expect(fs.existsSync(h.app.paths.workflowSvgFile)).toBe(false);
  });

  it('--json prints the graph model', async () => {
    const { output } = await run(shipped(), ['--json']);

    const graph = JSON.parse(output) as WorkflowGraph;
    expect(graph.nodes).toHaveLength(12);
    expect(graph.edges.filter(edge => edge.kind === 'loop')).toHaveLength(3);
    expect(graph.lanes.map(lane => lane.size)).toEqual(['small', 'medium', 'large']);
  });

  it('--task overlays the task in text, svg and json', async () => {
    const h = shipped();
    const id = seedLargeTask(h);

    const text = (await run(h, ['--task', id])).output;
    const svg = fs.readFileSync((await run(h, ['--task', id, '--svg'])).output, 'utf8');
    const json = JSON.parse((await run(h, ['--task', id, '--json'])).output) as WorkflowGraph;

    expect(text.split('\n')[0]).toBe(`${id} (large, review, running)`);
    expect(text).toContain('review x2 <- current');
    expect(lineOf(text, '\u2500\u2500 synthesize')).toMatch(/skipped$/);
    expect(svg).toMatch(/<title>review:[^<]*<\/title><rect class="box"[^>]*stroke-width="3"/);
    expect(json.task).toEqual({ id, stage: 'review', status: 'running' });
    expect(json.nodes.find(node => node.id === 'build')?.overlay).toEqual({ state: 'ran', runs: 2 });
  });

  it('--task with its own --size works and a different --size rejects', async () => {
    const h = shipped();
    const id = seedLargeTask(h);

    const { output } = await run(h, ['--task', id, '--size', 'large']);

    expect(output.split('\n')[0]).toBe(`${id} (large, review, running)`);

    await expect(run(h, ['--task', id, '--size', 'medium'])).rejects.toThrow(
      new FactoryError(`${id} is size large; drop --size or pass --size large.`)
    );
  });

  it('--task on an unsized task with --size rejects', async () => {
    const h = shipped();
    const id = seedUnsizedTask(h);

    await expect(run(h, ['--task', id, '--size', 'small'])).rejects.toThrow(
      new FactoryError(`${id} has no size; drop --size.`)
    );
  });

  it('--task on an onboard task draws the onboarding workflow', async () => {
    const h = shipped();
    const id = seedOnboardTask(h);

    const json = JSON.parse((await run(h, ['--task', id, '--json'])).output) as WorkflowGraph;

    expect(json.nodes.map(node => node.id)).toEqual(['scan', 'trial-checks', 'propose', 'apply', 'cleanup']);
    expect(json.nodes.find(node => node.id === 'scan')?.overlay?.state).toBe('current');
  });

  it('--task with an unknown id rejects', async () => {
    await expect(run(shipped(), ['--task', 'T-999'])).rejects.toThrow(new FactoryError('No task T-999'));
  });
});

describe('fac graph --files', () => {
  const FINDING_KINDS: readonly FileFindingKind[] = ['read-before-write', 'unread', 'loop-back'];

  it('--help lists --files and --check with examples', async () => {
    const help = await graphHelp(shipped());

    expect(help).toContain('--files');
    expect(help).toContain('--check');
    expect(help).toContain('$ fac graph --files\n');
    expect(help).toContain('$ fac graph --files --check');
  });

  it('prints By stage with runners and command stages without branches', async () => {
    const { output } = await run(shipped(), ['--files']);

    const lines = output.split('\n');
    expect(lines[0]).toBe('By stage');
    expect(lineOf(output, '\u2500\u2500 intake')).toContain('intake (claude sonnet)');
    const pr = lines.findIndex(line => line.endsWith('\u2500\u2500 pr  command'));
    expect(pr).toBeGreaterThan(0);
    expect(lines[pr + 1]).toMatch(/\u2500\u2500 ci /);
  });

  it('names every persona of a stage that runs several', async () => {
    const { output } = await run(harnessOf(new TastingWorkflow().config()), ['--files']);

    expect(output).toContain('taste  salt (claude) + heat (claude) + sour (claude)');
  });

  it('prints By file with writers, readers, loop-backs and unread files', async () => {
    const { output } = await run(shipped(), ['--files']);

    expect(output).toContain('\nBy file\n');
    expect(output).toContain('written by: fac, intake');
    expect(output).toContain('loop-back: review.md -> build');
    expect(output).toMatch(/ci\.md\n.*written by: ci\n.*unread/);
  });

  it('--size small lists only the small lane stages', async () => {
    const { output } = await run(shipped(), ['--files', '--size', 'small']);

    expect(output).not.toContain('plan-review');
    expect(output).not.toContain('\u2500\u2500 design ');
    expect(output).toContain('\u2500\u2500 build ');
  });

  it('--json prints the file flow', async () => {
    const { output } = await run(shipped(), ['--files', '--json']);

    const flow = JSON.parse(output) as FileFlow;

    expect(flow.stages.find(stage => stage.stage === 'ci')).toMatchObject({
      reads: ['plan.md', 'review.md'],
      writes: ['ci.md'],
    });

    expect(flow.files.find(entry => entry.file === 'plan.md')?.writtenBy).toEqual(['plan', 'synthesize']);
    expect(flow.findings.length).toBeGreaterThan(0);
    expect(flow.findings.every(finding => FINDING_KINDS.includes(finding.kind))).toBe(true);
  });

  it('--svg <file> writes the file-flow SVG under the current directory', async () => {
    const cwd = tempCwd();

    const { output } = await run(shipped(), ['--files', '--svg', 'out/f.svg'], { cwd });

    const file = path.join(cwd, 'out', 'f.svg');
    expect(output).toBe(file);
    const svg = fs.readFileSync(file, 'utf8');
    expect(SyntaxValidator.validate(svg)).toBe(true);
    expect(Object.keys(new XMLParser().parse(svg) as object)).toEqual(['svg']);
    expect(svg).toContain('class="read loop-back"');
  });

  it('--svg alone writes .factory/workflow-files.svg', async () => {
    const h = shipped();

    const { output } = await run(h, ['--files', '--svg'], { cwd: tempCwd() });

    expect(output).toBe(path.join(h.repo.root, '.factory', 'workflow-files.svg'));
    expect(fs.existsSync(output)).toBe(true);
  });

  it('--svg with a blank file names the files SVG', async () => {
    await expect(run(shipped(), ['--files', '--svg', ''])).rejects.toThrow(
      new FactoryError('--svg needs a file name; omit it to write .factory/workflow-files.svg.')
    );
  });

  it('--check exits 1 with one stderr line per blocking finding, and not at all when clean', async () => {
    const { notesOnly, clean } = GraphFixtures.files();

    const onShipped = await run(shipped(), ['--files', '--check']);
    const onNotes = await run(harnessOf(notesOnly), ['--files', '--check']);
    const onClean = await run(harnessOf(clean), ['--files', '--check']);

    expect(onShipped.exitCodes).toEqual([1]);
    expect(onShipped.errLines).toEqual(['unread: ci.md (written by ci)']);
    expect(onShipped.output).toContain('By stage');
    expect(onNotes.exitCodes).toEqual([1]);

    expect(onNotes.errLines).toEqual([
      findingSummary({ kind: 'read-before-write', file: 'notes.md', reader: 'notesy' }),
    ]);

    expect(onClean.exitCodes).toEqual([]);
    expect(onClean.errLines).toEqual([]);
  });

  it('--check without --files rejects', async () => {
    await expect(run(shipped(), ['--check'])).rejects.toThrow(new FactoryError('--check needs --files.'));
  });

  it('--task with --files rejects', async () => {
    await expect(run(shipped(), ['--files', '--task', 'T-001'])).rejects.toThrow(
      new FactoryError('--task cannot be combined with --files.')
    );
  });
});

describe('fac graph --deps', () => {
  function seed(h: DriverHarness, overrides: Partial<TaskState>): string {
    const task = EngineFixtures.task({ status: 'ready', runs: [], ...overrides, id: h.store.allocateId() });
    h.store.init(task);

    return task.id;
  }

  it('prints aligned lines, id, dashboard status and title, with linked tasks together', async () => {
    const h = shipped();
    const first = seed(h, { title: 'Split the store', status: 'paused' });
    const second = seed(h, { title: 'Add export', queueRank: 'a0' });
    const third = seed(h, { title: 'Map types', queueRank: 'a1', dependsOn: [first, second] });
    seed(h, { title: 'Import accounts', status: 'running' });
    seed(h, { title: 'Spike', queueRank: 'a2', dependsOn: [third], hold: { source: 'cli' } });

    const { output } = await run(h, ['--deps']);

    expect(output.split('\n')).toEqual([
      '\u25d0        T-004  running (stale)  Import accounts',
      '\u25d0        T-001  paused           Split the store',
      '\u2514\u2500 \u25cb     T-003  waiting          Map types (also waits for T-002)',
      '   \u2514\u2500 \u25cb  T-005  held             Spike',
      '\u25cb        T-002  queued           Add export',
    ]);
  });

  it('shows a done task only when an open one waits on it', async () => {
    const h = shipped();
    const finished = seed(h, { title: 'Finished', status: 'done' });
    seed(h, { title: 'Unrelated', status: 'done' });
    seed(h, { title: 'Follow-up', dependsOn: [finished, 'T-404'] });

    const { output } = await run(h, ['--deps']);

    expect(output.split('\n')).toEqual([
      '\u2713     T-001  done     Finished',
      '\u2514\u2500 \u25cb  T-003  waiting  Follow-up',
    ]);
  });

  it('says when no task is open', async () => {
    const h = shipped();
    expect((await run(h, ['--deps'])).output).toBe('No open tasks.');
    seed(h, { status: 'done' });
    seed(h, { status: 'cancelled' });

    expect((await run(h, ['--deps'])).output).toBe('No open tasks.');
  });

  it.each([
    ['--size', ['--size', 'small']],
    ['--task', ['--task', 'T-001']],
    ['--files', ['--files']],
    ['--check', ['--check']],
    ['--svg', ['--svg']],
    ['--svg', ['--svg', 'out.svg']],
    ['--json', ['--json']],
    ['--size', ['--json', '--files', '--size', 'huge']],
    ['--files', ['--check', '--files']],
  ])('rejects %s, given %j', async (option, args) => {
    await expect(run(shipped(), ['--deps', ...args])).rejects.toThrow(
      new FactoryError(`--deps cannot be combined with ${option}.`)
    );
  });

  it('--help lists --deps with an example', async () => {
    const help = await graphHelp(shipped());

    expect(help).toContain('--deps');
    expect(help).toContain('$ fac graph --deps\n      See which open tasks wait for which');
  });
});
