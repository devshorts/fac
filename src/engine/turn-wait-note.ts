const TURN_WAIT_PREFIX = 'waits for its turn';

/** `waits for its turn; T-012 runs this stage`, or `waits for its turn` when the holder is unknown. */
export function turnWaitNote(input: { holder: string | undefined }): string {
  return input.holder === undefined ? TURN_WAIT_PREFIX : `${TURN_WAIT_PREFIX}; ${input.holder} runs this stage`;
}

/** The note without its turn-wait lines; undefined when nothing is left. */
export function withoutTurnWait(note: string | undefined): string | undefined {
  const kept = note?.split('\n').filter(line => !line.startsWith(TURN_WAIT_PREFIX)) ?? [];

  return kept.length === 0 ? undefined : kept.join('\n');
}
