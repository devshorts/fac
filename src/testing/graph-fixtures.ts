import type { GraphTask, WorkflowGraphInput } from '../graph/workflow-graph.js';
import type { RunRecord } from '../tasks/task-state.js';

import { type Persona, PersonaSchema } from '../config/schema.js';
import { onboardWorkflow } from '../engine/task-workflow.js';
import { EngineFixtures } from './engine-fixtures.js';
import { SizedWorkflow } from './sized-workflow.js';

const AT = '2026-01-01T00:00:00.000Z';

export type GraphConfig = Pick<WorkflowGraphInput, 'personas' | 'workflow'>;

/** Workflows, personas and tasks for the graph model and renderer specs. */
export class GraphFixtures {
  /**
   * notesOnly: one persona stage, notesy, reads notes.md that nothing writes.
   * clean: stage a writes x.md; stage b reads x.md and brief.md.
   */
  static files(): { notesOnly: GraphConfig; clean: GraphConfig } {
    return {
      notesOnly: {
        workflow: EngineFixtures.workflow({
          stages: [{ name: 'notesy', description: 'Reads notes', persona: 'notesy' }],
        }),
        personas: GraphFixtures.personas([
          { name: 'notesy', description: 'Reads notes', prompt: 'You read.', reads: ['notes.md'] },
        ]),
      },
      clean: {
        workflow: EngineFixtures.workflow({
          stages: [
            { name: 'a', description: 'Writes x', persona: 'writer' },
            { name: 'b', description: 'Reads x', persona: 'reader' },
          ],
        }),
        personas: GraphFixtures.personas([
          { name: 'writer', description: 'Writes x', prompt: 'You write.', writes: ['x.md'] },
          { name: 'reader', description: 'Reads x', prompt: 'You read.', reads: ['x.md', 'brief.md'] },
        ]),
      },
    };
  }

  /** A large task at review after one structure/review loop; synthesize was skipped by its skipUnless. */
  static largeTask(): GraphTask {
    const ran = GraphFixtures.ran;

    return EngineFixtures.task({
      stage: 'review',
      status: 'running',
      size: { value: 'large', source: 'given' },
      runs: [
        ran('intake', { kind: 'setup', runId: 'setup' }),
        ran('intake'),
        ran('plan'),
        ran('plan-review'),
        ran('synthesize', { kind: 'skipped', skipReason: '"plan-review" reported FINDINGS: NO' }),
        ran('design'),
        ran('build'),
        ran('structure'),
        ran('review'),
        ran('build', { runId: 'build-2' }),
        ran('structure', { runId: 'structure-2' }),
        ran('review', { runId: 'review-2' }),
      ],
    });
  }

  /** The built-in onboarding workflow: scan -> trial-checks -> propose -> apply (apply-onboarding) -> cleanup. */
  static onboarding(): GraphConfig {
    return {
      workflow: onboardWorkflow(GraphFixtures.unsized().workflow),
      personas: GraphFixtures.personas([{ name: 'onboarder', description: 'Onboards', prompt: 'You onboard.' }]),
    };
  }

  static ran(stage: string, overrides: Partial<RunRecord> = {}): RunRecord {
    return EngineFixtures.run({ stage, startedAt: AT, ...overrides });
  }

  /** The shipped 13-stage sized workflow (SizedWorkflow). */
  static sized(): GraphConfig {
    return {
      workflow: EngineFixtures.workflow(SizedWorkflow.input()),
      personas: GraphFixtures.personas(SizedWorkflow.personas()),
    };
  }

  /** plan (persona planner on agy gemini-pro, gate human) -> build (command, onFail plan) -> cleanup. */
  static unsized(): GraphConfig {
    return {
      workflow: EngineFixtures.workflow({
        stages: [
          { name: 'plan', description: 'Plan', persona: 'planner', gate: 'human' },
          { name: 'build', description: 'Build', run: 'make', onFail: 'plan', maxLoops: 3 },
          { name: 'cleanup', description: 'Clean up', action: 'cleanup' },
        ],
      }),
      personas: GraphFixtures.personas([
        { name: 'planner', description: 'Plans', prompt: 'You plan.', runner: 'agy', model: 'gemini-pro' },
      ]),
    };
  }

  /** An unsized task at build after plan ran once and build failed back to plan once. */
  static unsizedTask(): GraphTask {
    const ran = GraphFixtures.ran;

    return EngineFixtures.task({
      stage: 'build',
      status: 'awaiting_gate',
      runs: [
        ran('plan'),
        ran('build', { kind: 'command' }),
        ran('plan', { runId: 'plan-2' }),
        ran('build', { kind: 'command', runId: 'build-2' }),
      ],
    });
  }

  private static personas(inputs: readonly unknown[]): ReadonlyMap<string, Persona> {
    const personas = inputs.map(input => PersonaSchema.parse(input));

    return new Map(personas.map(persona => [persona.name, persona]));
  }
}
