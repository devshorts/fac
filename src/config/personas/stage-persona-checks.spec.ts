import { describe, expect, it } from 'vitest';

import { NO_TOOLS_RUNNER_RULE, type Persona, PersonaSchema, StageSchema } from '../schema.js';
import { type LoadedPersonas, stagePersonaProblems } from './stage-persona-checks.js';

function personaWith(name: string, permissions: Persona['permissions']): Persona {
  return PersonaSchema.parse({ name, description: 'Plans', permissions, prompt: 'Write a plan.' });
}

function loaded(...personas: readonly Persona[]): LoadedPersonas {
  return { personas: new Map(personas.map(persona => [persona.name, persona])), personasDir: '.factory/personas' };
}

describe('stagePersonaProblems', () => {
  it('rejects an escalate step that moves a persona without tools to agy', () => {
    const stage = StageSchema.parse({
      name: 'plan',
      description: 'Plan it',
      persona: 'planner',
      escalate: [{ after: 1, runner: 'agy' }],
    });

    const problems = stagePersonaProblems(stage, loaded(personaWith('planner', 'none')));

    expect(problems).toEqual([{ path: 'escalate.0.runner', message: NO_TOOLS_RUNNER_RULE }]);
  });

  it('names the entry and the step in a stage with several personas', () => {
    const stage = StageSchema.parse({
      name: 'review',
      description: 'Review it',
      personas: [
        { persona: 'reviewer' },
        {
          persona: 'planner',
          escalate: [
            { after: 1, model: 'opus' },
            { after: 2, runner: 'agy' },
          ],
        },
      ],
    });

    const problems = stagePersonaProblems(
      stage,
      loaded(personaWith('reviewer', 'task-files'), personaWith('planner', 'none'))
    );

    expect(problems).toEqual([{ path: 'personas.1.escalate.1.runner', message: NO_TOOLS_RUNNER_RULE }]);
  });

  it.each([
    { runner: 'agy', model: undefined, permissions: 'task-files' },
    { runner: 'agy', model: undefined, permissions: 'full' },
    { runner: 'claude', model: undefined, permissions: 'none' },
    { runner: 'ollama', model: 'qwen3-coder:30b', permissions: 'none' },
  ] as const)('accepts a step to $runner for permissions: $permissions', ({ runner, model, permissions }) => {
    const stage = StageSchema.parse({
      name: 'plan',
      description: 'Plan it',
      persona: 'planner',
      escalate: [{ after: 1, runner, model }],
    });

    const problems = stagePersonaProblems(stage, loaded(personaWith('planner', permissions)));

    expect(problems).toEqual([]);
  });

  it('reports perScope writes that the persona does not write', () => {
    const stage = StageSchema.parse({
      name: 'review',
      description: 'Review it',
      personas: [{ persona: 'reviewer', perScope: { writes: ['review.md', 'notes.md'] } }],
    });

    const reviewer = { ...personaWith('reviewer', 'task-files'), writes: ['review.md'] };

    const problems = stagePersonaProblems(stage, loaded(reviewer));

    expect(problems).toEqual([
      { path: 'personas.0.perScope.writes', message: 'persona "reviewer" does not write notes.md' },
    ]);
  });
});
