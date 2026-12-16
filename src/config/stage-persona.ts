import type { Persona, PersonaStage } from './schema.js';

/** The stage's persona with the stage's reads and writes, when set, in place of the persona's own; undefined when not loaded. */
export function personaForStage(
  personas: ReadonlyMap<string, Persona>,
  stage: Pick<PersonaStage, 'persona' | 'reads' | 'writes'>
): Persona | undefined {
  const persona = personas.get(stage.persona);
  if (persona === undefined) {
    return undefined;
  }

  return { ...persona, reads: stage.reads ?? persona.reads, writes: stage.writes ?? persona.writes };
}
