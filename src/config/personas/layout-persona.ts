import type { FactoryConfig, Persona } from '../schema.js';

import { FactoryError } from '../../engine/errors.js';
import { requirePersona } from './required-persona.js';

/** The persona that changes the TUI's layout. Throws a FactoryError when its file is missing or gives it tools. */
export function requireLayoutPersona(config: FactoryConfig): Persona {
  const persona = requirePersona(config, {
    configKey: 'layoutPersona',
    defaultName: 'layout-editor',
    duty: 'changes the layout',
  });

  if (persona.permissions !== 'none') {
    throw new FactoryError(
      `.factory/personas/${persona.name}.yaml has permissions: ${persona.permissions}; the agent that changes the ` +
        'layout needs permissions: none.'
    );
  }

  return persona;
}
