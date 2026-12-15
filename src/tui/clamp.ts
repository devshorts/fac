export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** `value` kept inside 0..count-1; 0 when count is 0. */
export function clampIndex(value: number, count: number): number {
  return clamp(value, 0, Math.max(count - 1, 0));
}
