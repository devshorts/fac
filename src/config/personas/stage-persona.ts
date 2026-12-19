import type { Persona, PersonaEntry } from '../schema.js';

/** A persona's name, with the reads and writes that replace its own when set; a persona stage is one itself. */
export type PersonaOverrides = Pick<PersonaEntry, 'persona' | 'reads' | 'writes'>;

/** The stage's persona with the stage's reads and writes, when set, in place of the persona's own; undefined when not loaded. */
export function personaForStage(personas: ReadonlyMap<string, Persona>, stage: PersonaOverrides): Persona | undefined {
  const persona = personas.get(stage.persona);
  if (persona === undefined) {
    return undefined;
  }

  return { ...persona, reads: stage.reads ?? persona.reads, writes: stage.writes ?? persona.writes };
}
