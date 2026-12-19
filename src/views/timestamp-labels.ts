import { isValid, parseISO } from 'date-fns';

/** The canonical UTC ISO form of `raw`, or undefined when it is not an ISO-8601 timestamp. */
export function parseTimestamp(raw: string): string | undefined {
  const date = parseISO(raw);

  return isValid(date) ? date.toISOString() : undefined;
}

/** `YYYY-MM-DD` of a stored UTC ISO timestamp. */
export function formatDay(at: string): string {
  return at.slice(0, 10);
}

/** `HH:MM` of a stored UTC ISO timestamp. */
export function formatClock(at: string): string {
  return at.slice(11, 16);
}

/** `HH:MM:SS` of a stored UTC ISO timestamp. */
export function formatClockSeconds(at: string): string {
  return at.slice(11, 19);
}

/** For each item, the day label to show before it, or undefined. Undated items never start a new day. */
export function dayBreaks<T>(items: readonly T[], atOf: (item: T) => string | undefined): (string | undefined)[] {
  let lastDay: string | undefined;

  return items.map(item => {
    const at = atOf(item);
    if (at === undefined) {
      return undefined;
    }
    const day = formatDay(at);
    if (day === lastDay) {
      return undefined;
    }
    lastDay = day;

    return day;
  });
}
