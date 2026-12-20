import path from 'node:path';

import {
  isPersonaGroupStage,
  NO_TOOLS_RUNNER_RULE,
  OLLAMA_MODEL_RULE,
  type Persona,
  personaEntries,
  type PersonaGroupStage,
  personaOutputs,
  sizeCapOf,
  type Stage,
} from '../schema.js';
import { escalatedLaunch, hasEffortFlag } from '../stages/low-effort.js';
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
  const problems = [
    ...unknownPersonaProblems(stage, loaded),
    ...escalationProblems(stage, loaded.personas),
    ...sizeCapFileProblems(stage, loaded.personas),
  ];

  if (!isPersonaGroupStage(stage)) {
    return problems;
  }

  return [
    ...problems,
    ...fullPermissionProblems(stage, loaded.personas),
    ...sharedFileProblems(stage, loaded.personas),
    ...perScopeWriteProblems(stage, loaded.personas),
  ];
}

function perScopeWriteProblems(stage: PersonaGroupStage, personas: ReadonlyMap<string, Persona>): StageProblem[] {
  return stage.personas.flatMap((entry, index) => {
    const persona = personaForStage(personas, entry);
    if (persona === undefined || entry.perScope === undefined) {
      return [];
    }

    return entry.perScope.writes
      .filter(file => !persona.writes.includes(file))
      .map(file => ({
        path: `personas.${index}.perScope.writes`,
        message: `persona "${entry.persona}" does not write ${file}`,
      }));
  });
}

function escalationProblems(stage: Stage, personas: ReadonlyMap<string, Persona>): StageProblem[] {
  return personaEntries(stage).flatMap(({ persona: name, escalate = [] }, entryIndex) => {
    const persona = personas.get(name);
    if (persona === undefined) {
      return [];
    }
    const prefix = isPersonaGroupStage(stage) ? `personas.${entryIndex}.escalate` : 'escalate';

    return escalate.flatMap((step, index): StageProblem[] => {
      const { runner, model, effort } = escalatedLaunch(persona, step);
      const path = `${prefix}.${index}`;
      const runsWithoutTools = persona.permissions === 'none' && runner === 'agy';
      const missingModel = runner === 'ollama' && model === undefined;
      const unusedEffort = effort !== undefined && !hasEffortFlag(runner);

      return [
        ...(runsWithoutTools ? [{ path: `${path}.runner`, message: NO_TOOLS_RUNNER_RULE }] : []),
        ...(missingModel ? [{ path: `${path}.model`, message: OLLAMA_MODEL_RULE }] : []),
        ...(unusedEffort ? [{ path: `${path}.effort`, message: `${runner} has no effort flag` }] : []),
      ];
    });
  });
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

/** Reports nothing when a persona is unknown, since that persona might write the file. */
function sizeCapFileProblems(stage: Stage, personas: ReadonlyMap<string, Persona>): StageProblem[] {
  const cap = sizeCapOf(stage);
  if (cap === undefined) {
    return [];
  }
  const loaded = personaEntries(stage).map(entry => personaForStage(personas, entry));
  const mayWrite = loaded.some(persona => persona === undefined || personaOutputs(persona).includes(cap.file));

  return mayWrite ? [] : [{ path: 'sizeCap', message: `no persona of this stage writes ${cap.file}` }];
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
