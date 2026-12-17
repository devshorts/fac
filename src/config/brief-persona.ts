import type { FactoryConfig, Persona } from './schema.js';

import { FactoryError } from '../engine/errors.js';

const DEFAULT_BRIEF_PERSONA = 'brief-editor';

/** The persona that updates briefs. Throws a FactoryError that says how to add it when its file is missing. */
export function requireBriefPersona(config: FactoryConfig): Persona {
  const name = config.workflow.briefPersona ?? DEFAULT_BRIEF_PERSONA;
  const persona = config.personas.get(name);
  if (persona === undefined) {
    throw new FactoryError(
      `.factory/personas/${name}.yaml is missing; it defines the agent that updates briefs. Run \`fac init\` to add ` +
        'the shipped personas, or set briefPersona in .factory/factory.yaml to a persona you have.'
    );
  }

  return persona;
}
