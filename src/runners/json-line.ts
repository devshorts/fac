export type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseJsonObject(raw: string): JsonObject | undefined {
  try {
    const value: unknown = JSON.parse(raw);

    return isJsonObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function stringField(source: JsonObject, key: string): string | undefined {
  const value = source[key];

  return typeof value === 'string' ? value : undefined;
}

export function numberField(source: JsonObject, key: string): number | undefined {
  const value = source[key];

  return typeof value === 'number' ? value : undefined;
}

export function objectField(source: JsonObject, key: string): JsonObject | undefined {
  const value = source[key];

  return isJsonObject(value) ? value : undefined;
}

export function objectArrayField(source: JsonObject, key: string): JsonObject[] {
  const value = source[key];

  return Array.isArray(value) ? value.filter(isJsonObject) : [];
}

/** A non-negative integer field, else undefined (keeps fractional or negative counts out of state.yaml). */
export function countField(source: JsonObject, key: string): number | undefined {
  const value = numberField(source, key);

  return value !== undefined && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** A finite non-negative number field, else undefined. */
export function nonNegativeNumberField(source: JsonObject, key: string): number | undefined {
  const value = numberField(source, key);

  return value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;
}
