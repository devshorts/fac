import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { GraphFixtures } from '../testing/graph-fixtures.js';
import { SizedWorkflow } from '../testing/sized-workflow.js';
import { TastingWorkflow } from '../testing/tasting-workflow.js';
import { buildWorkflowGraph, type WorkflowGraph } from './workflow-graph.js';

const { sized, unsized, largeTask, ran } = GraphFixtures;

function node(graph: WorkflowGraph, id: string) {
  const found = graph.nodes.find(candidate => candidate.id === id);
  if (found === undefined) {
    throw new Error(`no node ${id}`);
  }

  return found;
}

function laneStatuses(graph: WorkflowGraph, index: number): Record<string, string> {
  const lane = graph.lanes[index];
  if (lane === undefined) {
    throw new Error(`no lane ${index}`);
  }

  return Object.fromEntries(lane.stages.map(stage => [stage.stage, stage.status]));
}

describe('buildWorkflowGraph', () => {
  it('an unsized workflow has one lane of size null where every stage runs', () => {
    const graph = buildWorkflowGraph(unsized());

    expect(graph.lanes.map(lane => lane.size)).toEqual([null]);
    expect(Object.values(laneStatuses(graph, 0))).toEqual(['runs', 'runs', 'runs']);

    expect(graph.edges).toEqual([
      { kind: 'next', from: 'plan', to: 'build' },
      { kind: 'next', from: 'build', to: 'cleanup' },
      { kind: 'loop', from: 'build', to: 'plan', maxLoops: 3 },
    ]);

    expect(graph.task).toBeUndefined();
  });

  it('runners name the persona with its runner and model, or command, or cleanup', () => {
    const graph = buildWorkflowGraph(unsized());

    expect(node(graph, 'plan').runner).toEqual({
      kind: 'persona',
      persona: 'planner',
      runner: 'agy',
      model: 'gemini-pro',
    });

    expect(node(graph, 'build').runner).toEqual({ kind: 'command' });
    expect(node(graph, 'cleanup').runner).toEqual({ kind: 'cleanup' });
    expect(node(graph, 'plan').gate).toBe('human');
    expect(node(graph, 'cleanup').gate).toBe('auto');
    expect(node(graph, 'plan').sizes).toBeNull();
    expect(node(graph, 'plan').skipUnless).toBeNull();
  });

  it('names a hook stage by its kind', () => {
    const { personas } = unsized();

    const workflow = EngineFixtures.workflow({
      stages: [{ name: 'checkpoint', description: 'Steps', hook: true }],
    });

    expect(node(buildWorkflowGraph({ personas, workflow }), 'checkpoint').runner).toEqual({ kind: 'hook' });
  });

  it('a stage with several personas lists each with its runner, model and sizes', () => {
    const tasting = new TastingWorkflow({
      entries: { salt: { sizes: ['medium', 'large'] } },
      personas: { heat: { runner: 'agy', model: 'gemini-pro' } },
    });

    const graph = buildWorkflowGraph(tasting.config());

    expect(node(graph, 'taste').runner).toEqual({
      kind: 'personas',
      personas: [
        { persona: 'salt', runner: 'claude', model: null, sizes: ['medium', 'large'] },
        { persona: 'heat', runner: 'agy', model: 'gemini-pro', sizes: null },
        { persona: 'sour', runner: 'claude', model: null, sizes: null },
      ],
    });
  });

  it('the onboarding workflow names its apply-onboarding and trial-checks actions', () => {
    const graph = buildWorkflowGraph(GraphFixtures.onboarding());

    expect(node(graph, 'apply').runner).toEqual({ kind: 'apply-onboarding' });
    expect(node(graph, 'trial-checks').runner).toEqual({ kind: 'trial-checks' });
  });

  it('a sized workflow has small, medium and large lanes with size-skipped stages', () => {
    const graph = buildWorkflowGraph(sized());

    expect(graph.lanes.map(lane => lane.size)).toEqual(['small', 'medium', 'large']);
    const small = laneStatuses(graph, 0);
    expect(Object.keys(small)).toEqual([...SizedWorkflow.STAGES]);

    expect(
      Object.entries(small)
        .filter(([, status]) => status === 'skipped')
        .map(([stage]) => stage)
    ).toEqual(['plan', 'plan-review', 'synthesize', 'design', 'structure']);

    expect(graph.lanes[0]?.stages[1]).toEqual({
      stage: 'plan',
      status: 'skipped',
      skipReason: 'size small is not in [medium, large]',
    });

    expect(laneStatuses(graph, 1).structure).toBe('runs');
    expect(node(graph, 'plan').sizes).toEqual(['medium', 'large']);
    expect(node(graph, 'plan').gate).toBe('if-needed');
  });

  it('a skipUnless stage is conditional where its size runs it', () => {
    const graph = buildWorkflowGraph(sized());

    expect(laneStatuses(graph, 2).synthesize).toBe('conditional');
    expect(laneStatuses(graph, 0).synthesize).toBe('skipped');
    expect(node(graph, 'synthesize').skipUnless).toEqual({ stage: 'plan-review', signal: 'FINDINGS' });
  });

  it('a skipWhen stage is conditional where its size runs it', () => {
    const graph = buildWorkflowGraph(GraphFixtures.sizeSetIntake());

    expect(laneStatuses(graph, 0)).toEqual({ intake: 'conditional', plan: 'skipped', build: 'runs' });
    expect(node(graph, 'intake').skipWhen).toBe('sizeSet');
    expect(node(graph, 'build').skipWhen).toBeNull();
  });

  it('onFail stages add loop edges with their maxLoops', () => {
    const graph = buildWorkflowGraph(sized());

    expect(graph.edges.filter(edge => edge.kind === 'loop')).toEqual([
      { kind: 'loop', from: 'structure', to: 'build', maxLoops: 1 },
      { kind: 'loop', from: 'review', to: 'build', maxLoops: 2 },
    ]);

    expect(graph.edges.filter(edge => edge.kind === 'next')).toHaveLength(SizedWorkflow.STAGES.length - 1);
  });

  it('size picks one lane', () => {
    const graph = buildWorkflowGraph({ ...sized(), size: 'small' });

    expect(graph.lanes.map(lane => lane.size)).toEqual(['small']);
  });

  it('a task overlays runs, loops, skipped runs and the current stage on its own lane', () => {
    const graph = buildWorkflowGraph({ ...sized(), task: largeTask() });

    expect(graph.lanes.map(lane => lane.size)).toEqual(['large']);
    expect(graph.task).toEqual({ id: 'T-001', stage: 'review', status: 'running' });
    expect(node(graph, 'intake').overlay).toEqual({ state: 'ran', runs: 1 });
    expect(node(graph, 'review').overlay).toEqual({ state: 'current', runs: 2 });
    expect(node(graph, 'build').overlay).toEqual({ state: 'ran', runs: 2 });
    expect(node(graph, 'synthesize').overlay).toEqual({ state: 'skipped', runs: 0 });
    expect(node(graph, 'pr').overlay).toEqual({ state: 'not-reached', runs: 0 });
  });

  it('a cancelled task has no current stage', () => {
    const graph = buildWorkflowGraph({
      ...unsized(),
      task: EngineFixtures.task({ stage: 'build', status: 'cancelled', runs: [ran('plan')] }),
    });

    expect(node(graph, 'plan').overlay).toEqual({ state: 'ran', runs: 1 });
    expect(node(graph, 'build').overlay).toEqual({ state: 'not-reached', runs: 0 });
  });

  it('a done task has no current stage', () => {
    const graph = buildWorkflowGraph({
      ...unsized(),
      task: EngineFixtures.task({ stage: 'cleanup', status: 'done', runs: [ran('plan')] }),
    });

    expect(graph.lanes.map(lane => lane.size)).toEqual([null]);
    expect(node(graph, 'plan').overlay).toEqual({ state: 'ran', runs: 1 });
    expect(node(graph, 'cleanup').overlay).toEqual({ state: 'not-reached', runs: 0 });
  });

  it('throws when a persona stage names a missing persona', () => {
    expect(() => buildWorkflowGraph({ workflow: unsized().workflow, personas: new Map() })).toThrow(/planner/);
  });

  it('imports nothing from the filesystem, the CLI or the TUI', () => {
    const source = fs.readFileSync(new URL('./workflow-graph.ts', import.meta.url), 'utf8');

    expect(source).not.toMatch(/from ['"](?:node:)?(?:fs|path)['"]|from ['"]\.\.\/(?:cli|tui)\//);
  });
});
