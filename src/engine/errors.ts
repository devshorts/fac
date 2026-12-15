/** An error whose message is safe and useful to show the user verbatim. */
export class FactoryError extends Error {
  override readonly name = 'FactoryError';
}
