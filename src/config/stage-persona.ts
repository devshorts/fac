import type { Persona, PersonaEntry } from './schema.js';

/** The persona a stage names, with the stage's overrides; a persona stage is one itself. */
export type StagePersona = Pick<PersonaEntry, 'persona' | 'reads' | 'writes'>;

/** The stage's persona with the stage's reads and writes, when set, in place of the persona's own; undefined when not loaded. */
export function personaForStage(personas: ReadonlyMap<string, Persona>, stage: StagePersona): Persona | undefined {
  const persona = personas.get(stage.persona);
  if (persona === undefined) {
    return undefined;
  }

  return { ...persona, reads: stage.reads ?? persona.reads, writes: stage.writes ?? persona.writes };
}
