import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { EngineFixtures } from '../testing/engine-fixtures.js';
import { GraphFixtures } from '../testing/graph-fixtures.js';
import { SizedWorkflow } from '../testing/sized-workflow.js';
import { buildWorkflowGraph, type WorkflowGraph, type WorkflowGraphInput } from './workflow-graph.js';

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

interface Case {
  readonly name: string;
  readonly input: () => WorkflowGraphInput;
  readonly check: (graph: WorkflowGraph) => void;
}

const CASES: readonly Case[] = [
  {
    name: 'an unsized workflow has one lane of size null where every stage runs',
    input: unsized,
    check: graph => {
      expect(graph.lanes.map(lane => lane.size)).toEqual([null]);
      expect(Object.values(laneStatuses(graph, 0))).toEqual(['runs', 'runs', 'runs']);

      expect(graph.edges).toEqual([
        { kind: 'next', from: 'plan', to: 'build' },
        { kind: 'next', from: 'build', to: 'cleanup' },
        { kind: 'loop', from: 'build', to: 'plan', maxLoops: 3 },
      ]);

      expect(graph.task).toBeUndefined();
    },
  },
  {
    name: 'runners name the persona with its runner and model, or command, or cleanup',
    input: unsized,
    check: graph => {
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
    },
  },
  {
    name: 'the onboarding workflow names its apply-onboarding and trial-checks actions',
    input: GraphFixtures.onboarding,
    check: graph => {
      expect(node(graph, 'apply').runner).toEqual({ kind: 'apply-onboarding' });
      expect(node(graph, 'trial-checks').runner).toEqual({ kind: 'trial-checks' });
    },
  },
  {
    name: 'a sized workflow has small, medium and large lanes with size-skipped stages',
    input: sized,
    check: graph => {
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
    },
  },
  {
    name: 'a skipUnless stage is conditional where its size runs it',
    input: sized,
    check: graph => {
      expect(laneStatuses(graph, 2).synthesize).toBe('conditional');
      expect(laneStatuses(graph, 0).synthesize).toBe('skipped');
      expect(node(graph, 'synthesize').skipUnless).toEqual({ stage: 'plan-review', signal: 'FINDINGS' });
    },
  },
  {
    name: 'onFail stages add loop edges with their maxLoops',
    input: sized,
    check: graph => {
      expect(graph.edges.filter(edge => edge.kind === 'loop')).toEqual([
        { kind: 'loop', from: 'structure', to: 'build', maxLoops: 1 },
        { kind: 'loop', from: 'review', to: 'build', maxLoops: 2 },
      ]);

      expect(graph.edges.filter(edge => edge.kind === 'next')).toHaveLength(SizedWorkflow.STAGES.length - 1);
    },
  },
  {
    name: 'size picks one lane',
    input: () => ({ ...sized(), size: 'small' }),
    check: graph => {
      expect(graph.lanes.map(lane => lane.size)).toEqual(['small']);
    },
  },
  {
    name: 'a task overlays runs, loops, skipped runs and the current stage on its own lane',
    input: () => ({ ...sized(), task: largeTask() }),
    check: graph => {
      expect(graph.lanes.map(lane => lane.size)).toEqual(['large']);
      expect(graph.task).toEqual({ id: 'T-001', stage: 'review', status: 'running' });
      expect(node(graph, 'intake').overlay).toEqual({ state: 'ran', runs: 1 });
      expect(node(graph, 'review').overlay).toEqual({ state: 'current', runs: 2 });
      expect(node(graph, 'build').overlay).toEqual({ state: 'ran', runs: 2 });
      expect(node(graph, 'synthesize').overlay).toEqual({ state: 'skipped', runs: 0 });
      expect(node(graph, 'pr').overlay).toEqual({ state: 'not-reached', runs: 0 });
    },
  },
  {
    name: 'a cancelled task has no current stage',
    input: () => ({
      ...unsized(),
      task: EngineFixtures.task({ stage: 'build', status: 'cancelled', runs: [ran('plan')] }),
    }),
    check: graph => {
      expect(node(graph, 'plan').overlay).toEqual({ state: 'ran', runs: 1 });
      expect(node(graph, 'build').overlay).toEqual({ state: 'not-reached', runs: 0 });
    },
  },
  {
    name: 'a done task has no current stage',
    input: () => ({
      ...unsized(),
      task: EngineFixtures.task({ stage: 'cleanup', status: 'done', runs: [ran('plan')] }),
    }),
    check: graph => {
      expect(graph.lanes.map(lane => lane.size)).toEqual([null]);
      expect(node(graph, 'plan').overlay).toEqual({ state: 'ran', runs: 1 });
      expect(node(graph, 'cleanup').overlay).toEqual({ state: 'not-reached', runs: 0 });
    },
  },
];

describe('buildWorkflowGraph', () => {
  it.each(CASES.map(testCase => [testCase.name, testCase] as const))('%s', (_name, testCase) => {
    testCase.check(buildWorkflowGraph(testCase.input()));
  });

  it('throws when a persona stage names a missing persona', () => {
    expect(() => buildWorkflowGraph({ workflow: unsized().workflow, personas: new Map() })).toThrow(/planner/);
  });

  it('imports nothing from the filesystem, the CLI or the TUI', () => {
    const source = fs.readFileSync(new URL('./workflow-graph.ts', import.meta.url), 'utf8');

    expect(source).not.toMatch(/from ['"](?:node:)?(?:fs|path)['"]|from ['"]\.\.\/(?:cli|tui)\//);
  });
});
