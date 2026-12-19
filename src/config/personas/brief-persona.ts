import type { FactoryConfig, Persona } from '../schema.js';

import { requirePersona } from './required-persona.js';

/** The persona that updates briefs. Throws a FactoryError that says how to add it when its file is missing. */
export function requireBriefPersona(config: FactoryConfig): Persona {
  return requirePersona(config, { configKey: 'briefPersona', defaultName: 'brief-editor', duty: 'updates briefs' });
}
