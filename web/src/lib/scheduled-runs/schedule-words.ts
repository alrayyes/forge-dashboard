// A workflow's cron lines in words. The server sends each line as written and
// says when the next run is, so this only phrases: a line it has no words for
// stays as written.

import type { Schema } from '#lib/data/api.js';

type ScheduleLine = Schema<'ScheduledWorkflow'>['schedules'][number];

export type ScheduleWords = { text: string; raw: boolean };

const SHORTHANDS: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

const DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const pad = (n: number) => String(n).padStart(2, '0');

// The number a field holds, or null for anything but one plain number in range.
function num(field: string, max: number): number | null {
  return /^\d+$/.test(field) && Number(field) <= max ? Number(field) : null;
}

// The N of a `*/N` field.
function step(field: string): number | null {
  const found = /^\*\/(\d+)$/.exec(field);
  return found ? Number(found[1]) : null;
}

const plural = (n: number, unit: string) =>
  n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;

const atMinute = (minute: number) =>
  minute === 0 ? '' : ` at :${pad(minute)}`;

// A step starts again each hour or day, so only one that divides it is even.
const even = (every: number, whole: number, unit: string) =>
  whole % every === 0 ? plural(every, unit) : null;

// A line that runs more than once a day.
function frequent(minute: string, hour: string): string | null {
  if (hour === '*') {
    if (minute === '*') return 'Every minute';
    const every = step(minute);
    if (every !== null) return even(every, 60, 'minute');
    const m = num(minute, 59);
    return m === null ? null : `Every hour${atMinute(m)}`;
  }
  const every = step(hour);
  const m = num(minute, 59);
  const hours = every === null || m === null ? null : even(every, 24, 'hour');
  return hours && `${hours}${atMinute(m as number)}`;
}

function weekday(field: string): number | null {
  const named = DAYS.findIndex(
    (day) => day.slice(0, 3).toLowerCase() === field.toLowerCase(),
  );
  if (named >= 0) return named;
  const n = num(field, 7);
  return n === null ? null : n % 7;
}

function weekdays(field: string): string | null {
  const ends = field.split('-');
  if (ends.length === 2) {
    const [from, to] = ends.map(weekday);
    return from === null || to === null ? null : `${DAYS[from]} to ${DAYS[to]}`;
  }
  const days = field.split(',').map(weekday);
  if (days.some((d) => d === null)) return null;
  const names = days.map((d) => DAYS[d as number]);
  const last = names.pop();
  return names.length === 0
    ? `Every ${last}`
    : `Every ${names.join(', ')} and ${last}`;
}

function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

// The days a once-a-day line runs on.
function onDays(dom: string, month: string, dow: string): string | null {
  if (dom === '*' && month === '*')
    return dow === '*' ? 'Every day' : weekdays(dow);
  if (dow !== '*') return null;
  const day = num(dom, 31);
  if (day === null) return null;
  if (month === '*') return `On the ${ordinal(day)} of the month`;
  const named = MONTHS[(num(month, 12) ?? 0) - 1];
  return named ? `On ${day} ${named}` : null;
}

function phrase(cron: string, zone: string): string | null {
  const fields = cron.split(/\s+/);
  if (fields.length !== 5) return null;
  const [minute, hour, dom, month, dow] = fields;
  const m = num(minute, 59);
  const h = num(hour, 23);
  if (m !== null && h !== null) {
    const days = onDays(dom, month, dow);
    return days && `${days} at ${pad(h)}:${pad(m)} ${zone}`;
  }
  const everyDay = dom === '*' && month === '*' && dow === '*';
  return everyDay ? frequent(minute, hour) : null;
}

// A Forgejo `@every 1h30m` line, which has an interval and no times.
function interval(cron: string): string | null {
  const found = /^@every\s+(?:(\d+)h)?(?:(\d+)m(?!s))?(?:0s)?$/.exec(cron);
  if (!found) return null;
  const minutes = Number(found[1] ?? 0) * 60 + Number(found[2] ?? 0);
  if (minutes === 0) return null;
  return minutes % 60 === 0
    ? plural(minutes / 60, 'hour')
    : plural(minutes, 'minute');
}

function lineWords(line: ScheduleLine): ScheduleWords {
  const every = interval(line.cron);
  if (every) return { text: every, raw: false };
  if (line.error) return { text: 'Schedule can’t be read', raw: false };
  const prefixed = /^(?:CRON_TZ|TZ)=(\S+)\s+(.*)$/.exec(line.cron);
  const cron = prefixed ? prefixed[2] : line.cron;
  const zone = prefixed?.[1] ?? line.timezone ?? 'UTC';
  const said = phrase(SHORTHANDS[cron] ?? cron, zone);
  return said
    ? { text: said, raw: false }
    : { text: `${cron} ${zone}`, raw: true };
}

/** Says a workflow's schedule: one or two lines in words, or how many. */
export function scheduleWords(lines: ScheduleLine[]): ScheduleWords {
  if (lines.length > 2)
    return { text: `${lines.length} schedules`, raw: false };
  const said = lines.map(lineWords);
  const broken = said.find((w) => w.text === 'Schedule can’t be read');
  if (broken) return broken;
  return {
    text: said
      .map((w, i) =>
        i === 0
          ? w.text
          : w.text.replace(/^(Every|On)\b/, (word) => word.toLowerCase()),
      )
      .join(' and '),
    raw: said.some((w) => w.raw),
  };
}
