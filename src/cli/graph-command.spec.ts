import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { afterEach, describe, expect, it } from 'vitest';

import { FactoryError } from '../engine/errors.js';
import type { WorkflowGraph } from '../graph/workflow-graph.js';
import { CapturingCliContext } from '../testing/capturing-cli-context.js';
import { DriverHarness } from '../testing/driver-harness.js';
import { EngineFixtures } from '../testing/engine-fixtures.js';
import { GraphFixtures } from '../testing/graph-fixtures.js';
import { ShippedConfig } from '../testing/shipped-config.js';
import { buildProgram } from './program.js';

const harnesses: DriverHarness[] = [];
const tempDirs: string[] = [];

afterEach(() => {
  harnesses.splice(0).forEach((created) => created.dispose());
  tempDirs.splice(0).forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
});

/** A temp repo running the workflow and personas `fac init` ships. */
function shipped(): DriverHarness {
  const config = ShippedConfig.load();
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
  const task = EngineFixtures.task({ id: h.store.allocateId(), kind: 'onboard', stage: 'onboard', status: 'awaiting_gate' });
  h.store.init(task);
  return task.id;
}

function lineOf(text: string, fragment: string): string {
  return text.split('\n').find((line) => line.includes(fragment)) ?? '';
}

describe('fac graph', () => {
  it('prints one branch per size with runner and gate', async () => {
    const { output } = await run(shipped(), []);

    expect(output.split('\n')[0]).toBe('workflow: 13 stages, lanes small | medium | large');
    expect(output).toContain('\n+-- small\n');
    expect(output).toContain('\n+-- medium\n');
    expect(output).toContain('\n`-- large\n');
    expect(lineOf(output, '+-- plan ')).toMatch(/planner \(claude[^)]*\)\s+gate if-needed\s+skipped: size small is not in \[medium, large\]/);
    expect(output).toContain('if plan-review FINDINGS');
    expect(lineOf(output, '+-- ci ')).toContain('gate human');
  });

  it('prints loop-backs', async () => {
    const { output } = await run(shipped(), []);

    expect(output).toContain('review --FAIL--> build (max 2)');
    expect(output).toContain('structure --FAIL--> build (max 1)');
    expect(output).toContain('pr --FAIL--> build (max 1)');
    expect(output).toContain('merge --FAIL--> build (max 1)');
  });

  it('prints a single path without sizes', async () => {
    const { output } = await run(unsized(), []);

    expect(output.split('\n')).toEqual([
      'workflow: 2 stages',
      '+-- plan   planner (claude)  gate auto',
      '`-- build  command           gate auto',
      '    `-- build --FAIL--> plan (max 2)',
    ]);
  });

  it('--size small prints only the small branch', async () => {
    const { output } = await run(shipped(), ['--size', 'small']);

    expect(output.split('\n').slice(0, 2)).toEqual(['workflow: 13 stages, lanes small', '`-- small']);
    expect(output).not.toContain('-- medium');
    expect(output).not.toContain('-- large');
  });

  it('--size huge rejects with the valid sizes', async () => {
    await expect(run(shipped(), ['--size', 'huge'])).rejects.toThrow(
      new FactoryError('Unknown size "huge". Valid sizes: small, medium, large.'),
    );
  });

  it('--svg writes .factory/workflow.svg under the repo root and prints its path', async () => {
    const h = shipped();

    const { output } = await run(h, ['--svg'], { cwd: tempCwd() });

    const file = path.join(h.repo.root, '.factory', 'workflow.svg');
    expect(output).toBe(file);
    const svg = fs.readFileSync(file, 'utf8');
    expect(XMLValidator.validate(svg)).toBe(true);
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
      new FactoryError('--svg needs a file name; omit it to write .factory/workflow.svg.'),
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
    expect(graph.nodes).toHaveLength(13);
    expect(graph.edges.filter((edge) => edge.kind === 'loop')).toHaveLength(4);
    expect(graph.lanes.map((lane) => lane.size)).toEqual(['small', 'medium', 'large']);
  });

  it('--task overlays the task in text, svg and json', async () => {
    const h = shipped();
    const id = seedLargeTask(h);

    const text = (await run(h, ['--task', id])).output;
    const svg = fs.readFileSync((await run(h, ['--task', id, '--svg'])).output, 'utf8');
    const json = JSON.parse((await run(h, ['--task', id, '--json'])).output) as WorkflowGraph;

    expect(text.split('\n')[0]).toBe(`${id} (large, review, running)`);
    expect(text).toContain('review x2 <- current');
    expect(lineOf(text, '-- synthesize')).toMatch(/skipped$/);
    expect(svg).toMatch(/<title>review:[^<]*<\/title><rect class="box"[^>]*stroke-width="3"/);
    expect(json.task).toEqual({ id, stage: 'review', status: 'running' });
    expect(json.nodes.find((node) => node.id === 'build')?.overlay).toEqual({ state: 'ran', runs: 2 });
  });

  it('--task with its own --size works and a different --size rejects', async () => {
    const h = shipped();
    const id = seedLargeTask(h);

    const { output } = await run(h, ['--task', id, '--size', 'large']);

    expect(output.split('\n')[0]).toBe(`${id} (large, review, running)`);
    await expect(run(h, ['--task', id, '--size', 'medium'])).rejects.toThrow(
      new FactoryError(`${id} is size large; drop --size or pass --size large.`),
    );
  });

  it('--task on an unsized task with --size rejects', async () => {
    const h = shipped();
    const id = seedUnsizedTask(h);

    await expect(run(h, ['--task', id, '--size', 'small'])).rejects.toThrow(new FactoryError(`${id} has no size; drop --size.`));
  });

  it('--task on an onboard task draws the onboarding workflow', async () => {
    const h = shipped();
    const id = seedOnboardTask(h);

    const json = JSON.parse((await run(h, ['--task', id, '--json'])).output) as WorkflowGraph;

    expect(json.nodes.map((node) => node.id)).toEqual(['onboard', 'apply', 'cleanup']);
    expect(json.nodes.find((node) => node.id === 'onboard')?.overlay?.state).toBe('current');
  });

  it('--task with an unknown id rejects', async () => {
    await expect(run(shipped(), ['--task', 'T-999'])).rejects.toThrow(new FactoryError('No task T-999'));
  });
});
