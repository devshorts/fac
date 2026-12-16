import { type Duration, formatDuration, intervalToDuration } from 'date-fns';

const SHORT_UNITS: Record<string, string> = {
  xSeconds: 's',
  xMinutes: 'm',
  xHours: 'h',
  xDays: 'd',
};

/** date-fns locale fragment that writes "2h 14m" instead of "2 hours 14 minutes". */
const shortLocale = {
  formatDistance: (token: string, count: number) => `${count}${SHORT_UNITS[token] ?? ''}`,
};

function unitsFor(duration: Duration): (keyof Duration)[] {
  if ((duration.days ?? 0) > 0) {
    return ['days', 'hours'];
  }
  if ((duration.hours ?? 0) > 0) {
    return ['hours', 'minutes'];
  }
  if ((duration.minutes ?? 0) > 0) {
    return ['minutes'];
  }

  return ['seconds'];
}

/** A non-negative span in milliseconds as its two largest units, e.g. "12m", "2h 14m", "3d 4h", "45s". */
export function shortDuration(ms: number): string {
  const duration = intervalToDuration({ start: 0, end: Math.max(0, Math.round(ms / 1000) * 1000) });
  const text = formatDuration(duration, { format: unitsFor(duration), locale: shortLocale });

  return text === '' ? '0s' : text;
}

const COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 0 });

/** 182345 -> "182k". */
export function compactCount(count: number): string {
  return COMPACT.format(count).toLowerCase();
}
