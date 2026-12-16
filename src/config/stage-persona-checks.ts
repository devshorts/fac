import path from 'node:path';

import {
  isPersonaGroupStage,
  type Persona,
  personaEntries,
  type PersonaGroupStage,
  personaOutputs,
  type Stage,
} from './schema.js';
import { personaForStage } from './stage-persona.js';

export interface StageProblem {
  /** Dotted path inside the stage. */
  path: string;
  message: string;
}

export interface LoadedPersonas {
  personas: ReadonlyMap<string, Persona>;
  /** Named in messages, so relative to the repo root. */
  personasDir: string;
}

/** What is wrong with the personas a stage names, as far as the schema cannot tell without the persona files. */
export function stagePersonaProblems(stage: Stage, loaded: LoadedPersonas): StageProblem[] {
  const unknown = unknownPersonaProblems(stage, loaded);
  if (!isPersonaGroupStage(stage)) {
    return unknown;
  }

  return [...unknown, ...fullPermissionProblems(stage, loaded.personas), ...sharedFileProblems(stage, loaded.personas)];
}

function unknownPersonaProblems(stage: Stage, { personas, personasDir }: LoadedPersonas): StageProblem[] {
  return personaEntries(stage).flatMap(({ persona }, index) => {
    if (personas.has(persona)) {
      return [];
    }

    return [
      {
        path: isPersonaGroupStage(stage) ? `personas.${index}.persona` : 'persona',
        message: `unknown persona "${persona}" (no ${path.join(personasDir, `${persona}.yaml`)})`,
      },
    ];
  });
}

function fullPermissionProblems(stage: PersonaGroupStage, personas: ReadonlyMap<string, Persona>): StageProblem[] {
  return stage.personas.flatMap(({ persona }, index) => {
    if (personas.get(persona)?.permissions !== 'full') {
      return [];
    }
    const message = `persona "${persona}" has permissions: full; the personas of a stage share one worktree`;

    return [{ path: `personas.${index}.persona`, message }];
  });
}

/** Sizes do not matter: a task without a size runs every entry. */
function sharedFileProblems(stage: PersonaGroupStage, personas: ReadonlyMap<string, Persona>): StageProblem[] {
  const writers = new Map<string, string>();
  const problems: StageProblem[] = [];

  for (const entry of stage.personas) {
    const persona = personaForStage(personas, entry);

    for (const file of persona === undefined ? [] : personaOutputs(persona)) {
      const first = writers.get(file);
      if (first === undefined) {
        writers.set(file, entry.persona);
      } else {
        problems.push({ path: 'personas', message: `"${first}" and "${entry.persona}" both write ${file}` });
      }
    }
  }

  return problems;
}
