import { createSubscriber } from 'svelte/reactivity';
import type { Schema } from './data/api.js';

// One place that turns an instant into text, so every page names the same
// zone (#996). Some browsers (Firefox with privacy.resistFingerprinting, Tor
// Browser) report UTC to every page, so reading the browser's zone alone
// can't be trusted: the account can save a zone of its own, and that wins.
// With none saved, the browser's zone is used. A short zone label always
// goes with a time, so a reader can see which zone it is in.
//
// The label comes from Intl and follows the viewer's locale: en-GB writes
// Europe/Amsterdam as "CEST", en-US as "GMT+2". That is Intl, not a bug here.
// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/DateTimeFormat#timezonename

// The saved zone: an IANA name, or "" for the browser's own. Reactive, so a
// Svelte template that calls a formatter below redraws when it changes.
export const timezone = $state({ setting: '' });

let loading: Promise<void> | undefined;
// Counts the calls below, so a read can tell a zone was set after it began.
let sets = 0;
const listeners = new Set<() => void>();

// For code outside Svelte's reactivity (the dashboard builds its DOM by
// hand). Returns the way to stop listening.
export function onTimezoneChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Saves nothing: the Settings control PUTs the value, then tells every
// page here.
export function setTimezoneSetting(zone: string): void {
  sets += 1;
  if (timezone.setting === zone) return;
  timezone.setting = zone;
  for (const listener of listeners) listener();
}

// Reads the saved zone once per page load. A failed or empty answer leaves
// the browser's zone in charge, and an answer that a choice has overtaken is
// dropped (#7823).
export function loadTimezone(): Promise<void> {
  loading ??= (async () => {
    const setsAtStart = sets;
    try {
      const res = await fetch('/api/v1/settings/timezone', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const data = (await res.json()) as Partial<Schema<'TimezoneResponse'>>;
      if (sets === setsAtStart) setTimezoneSetting(data.timezone ?? '');
    } catch {
      /* offline, signed out, etc.: the browser's zone stands */
    }
  })();
  return loading;
}

// One timer for every reader of the time below, stopped with the last of them.
const everyMinute = createSubscriber((update) => {
  const timer = setInterval(update, 60_000);
  return () => clearInterval(timer);
});

// Now, for what changes with the calendar: read inside an effect or a derived,
// it is read again every minute, so a page left open past midnight turns over
// with no new data.
export function tickingNow(): number {
  everyMinute();
  return Date.now();
}

// Building an Intl.DateTimeFormat costs far more than using one, and a list
// asks for several per row, so each is built once per locale, zone and option
// set and kept (#8704). A changed zone is another key, so it is followed.
const formatters = new Map<string, Intl.DateTimeFormat>();

export function formatterFor(
  locale: string | undefined,
  timeZone: string,
  options: Omit<Intl.DateTimeFormatOptions, 'timeZone'> = {},
): Intl.DateTimeFormat {
  const key = JSON.stringify([locale, timeZone, options]);
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone });
    formatters.set(key, formatter);
  }
  return formatter;
}

// Kept only until the current task's work is done: one build for a whole list,
// and a system zone changed under an open page still shows on the next draw.
let systemZone: string | undefined;

export function browserZone(): string {
  if (systemZone === undefined) {
    systemZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    queueMicrotask(() => {
      systemZone = undefined;
    });
  }
  return systemZone;
}

// Names the engine has refused, so a bad saved zone isn't tried once per row.
const refused = new Set<string>();

// Whether the engine accepts the name, so a saved zone it can't format
// falls back instead of throwing on every render.
function usable(zone: string): boolean {
  if (refused.has(zone)) return false;
  try {
    formatterFor(undefined, zone);
    return true;
  } catch {
    refused.add(zone);
    return false;
  }
}

export function effectiveZone(): string {
  return timezone.setting && usable(timezone.setting)
    ? timezone.setting
    : browserZone();
}

// The calendar date (2006-01-02) of an instant in a zone. en-CA writes
// year-month-day, so two of them compare as strings.
export function dayKey(date: Date, zone: string): string {
  return formatterFor('en-CA', zone, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function parse(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

// "14:00 CEST", with the date in front ("6 Oct, 14:00 CEST") when the
// instant is not on today's date in the zone, and the year too when it is
// not this year. The "resets at" shape. `zone` and `now` are for the
// caller that already knows them.
export function formatTime(
  iso: string,
  zone: string = effectiveZone(),
  now: number = Date.now(),
): string {
  const date = parse(iso);
  if (!date) return iso;
  const sameDay = dayKey(date, zone) === dayKey(new Date(now), zone);
  const sameYear =
    dayKey(date, zone).slice(0, 4) === dayKey(new Date(now), zone).slice(0, 4);
  return formatterFor(undefined, zone, {
    ...(sameDay
      ? {}
      : {
          day: 'numeric',
          month: 'short',
          ...(sameYear ? {} : { year: 'numeric' }),
        }),
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

// Past this a count of days says nothing a reader can use.
const DATE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

// "3 Mar", or "8 Nov 2023" from another year, for an instant more than 30
// days back; null for anything newer or unreadable, which each caller words
// as an age (#9044).
export function oldDate(
  iso: string,
  now: number = Date.now(),
  zone: string = effectiveZone(),
): string | null {
  const date = parse(iso);
  if (!date || now - date.getTime() <= DATE_AFTER_MS) return null;
  const sameYear =
    dayKey(date, zone).slice(0, 4) === dayKey(new Date(now), zone).slice(0, 4);
  return formatterFor('en-GB', zone, {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
}

// How long since an instant, "12 min", "3 h", "45 d": a duration, so it never
// turns into a date. '' with no instant, 'just now' under a minute.
export function elapsed(iso: string | null, now: number = Date.now()): string {
  if (!iso) return '';
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const minutes = Math.max(0, Math.round((now - then) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} d`;
}

// The same duration as the rows write it, "12m", "3h", "45d".
export function elapsedShort(iso: string, now: number = Date.now()): string {
  return elapsed(iso, now).replace(
    /^(\d+) (min|h|d)$/,
    (_, count: string, unit: string) => count + unit[0],
  );
}

// A past moment: "12 min ago", "3 h ago", "2 d ago", then its date.
export function ago(iso: string | null, now: number = Date.now()): string {
  const since = elapsed(iso, now);
  if (!since || since === 'just now') return since;
  return oldDate(iso as string, now) ?? `${since} ago`;
}

// The exact time, with the age beside it while the age isn't just that date.
export function formatWithAge(iso: string, now: number = Date.now()): string {
  const exact = formatDateTime(iso);
  return oldDate(iso, now) ? exact : `${exact} (${ago(iso, now)})`;
}

// Just the clock, "14:32", in the zone: short enough for a chip's label.
// The date and the zone label are formatTime's job.
export function formatClock(
  iso: string,
  zone: string = effectiveZone(),
  seconds = false,
): string {
  const date = parse(iso);
  if (!date) return iso;
  return formatterFor(undefined, zone, {
    hour: '2-digit',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
    hourCycle: 'h23',
  }).format(date);
}

// The calendar date in the zone, with no time and so no label.
export function formatDate(
  iso: string,
  zone: string = effectiveZone(),
): string {
  const date = parse(iso);
  if (!date) return iso;
  return formatterFor(undefined, zone).format(date);
}

// Date, time and zone label, whatever day it is: for a log line or a
// preview, where the day matters every time.
export function formatDateTime(
  iso: string,
  zone: string = effectiveZone(),
): string {
  const date = parse(iso);
  if (!date) return iso;
  return formatterFor(undefined, zone, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

// Every IANA zone the engine knows, with UTC kept in (Chrome's list leaves it
// out), and `include` so a saved name the list lacks still shows. Engines
// without Intl.supportedValuesOf get just those two.
export function zoneNames(include = ''): string[] {
  let names: string[] = [];
  try {
    names = Intl.supportedValuesOf('timeZone');
  } catch {
    /* an engine without supportedValuesOf */
  }
  return [...new Set([...names, 'UTC', ...(include ? [include] : [])])].sort();
}
