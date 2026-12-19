import type { FactoryConfig, Persona } from '../schema.js';

import { FactoryError } from '../../engine/errors.js';

interface PersonaRole {
  /** The factory.yaml key that names another persona. */
  readonly configKey: 'briefPersona' | 'layoutPersona';
  /** Used when the key is absent. */
  readonly defaultName: string;
  /** Completes "the agent that ...", e.g. "updates briefs". */
  readonly duty: string;
}

/** The persona that fills the role. Throws a FactoryError that says how to add it when its file is missing. */
export function requirePersona(config: FactoryConfig, role: PersonaRole): Persona {
  const name = config.workflow[role.configKey] ?? role.defaultName;
  const persona = config.personas.get(name);
  if (persona === undefined) {
    throw new FactoryError(
      `.factory/personas/${name}.yaml is missing; it defines the agent that ${role.duty}. Run \`fac init\` to add ` +
        `the shipped personas, or set ${role.configKey} in .factory/factory.yaml to a persona you have.`
    );
  }

  return persona;
}
