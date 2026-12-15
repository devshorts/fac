/** The value, or an error naming what is missing. */
export function requiredValue<T>(value: T | null | undefined, name: string): T {
  if (value === null || value === undefined) {
    throw new Error(`missing ${name}`);
  }

  return value;
}
