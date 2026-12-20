import type { Persona } from '../schema.js';

/** "review.md" + "a/b" -> "review.a+b.md". "%" then "+" are percent-encoded first, then "/" becomes "+". */
export function scopedFileName(file: string, folder: string): string {
  const suffix = folder.replaceAll('%', '%25').replaceAll('+', '%2B').replaceAll('/', '+');
  const dot = file.lastIndexOf('.');

  return dot <= 0 ? `${file}.${suffix}` : `${file.slice(0, dot)}.${suffix}${file.slice(dot)}`;
}

/** reads (only those in input.writes), writes and captureTo under scoped names; writes outside input.writes dropped. */
export function personaForScope(persona: Persona, input: { folder: string; writes: readonly string[] }): Persona {
  const scoped = new Set(input.writes);
  const rename = (file: string): string => (scoped.has(file) ? scopedFileName(file, input.folder) : file);
  const { captureTo, ...rest } = persona;
  const capture = captureTo !== undefined && scoped.has(captureTo) ? rename(captureTo) : undefined;

  return {
    ...rest,
    reads: persona.reads.map(rename),
    writes: persona.writes.filter(file => scoped.has(file)).map(rename),
    ...(capture === undefined ? {} : { captureTo: capture }),
  };
}
