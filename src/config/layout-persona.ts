import type { FactoryConfig, Persona } from './schema.js';

import { FactoryError } from '../engine/errors.js';

const DEFAULT_LAYOUT_PERSONA = 'layout-editor';

/** The persona that changes the TUI's layout. Throws a FactoryError when its file is missing or gives it tools. */
export function requireLayoutPersona(config: FactoryConfig): Persona {
  const name = config.workflow.layoutPersona ?? DEFAULT_LAYOUT_PERSONA;
  const persona = config.personas.get(name);
  if (persona === undefined) {
    throw new FactoryError(
      `.factory/personas/${name}.yaml is missing; it defines the agent that changes the layout. Run \`fac init\` to ` +
        'add the shipped personas, or set layoutPersona in .factory/factory.yaml to a persona you have.'
    );
  }

  if (persona.permissions !== 'none') {
    throw new FactoryError(
      `.factory/personas/${name}.yaml has permissions: ${persona.permissions}; the agent that changes the layout ` +
        'needs permissions: none.'
    );
  }

  return persona;
}
