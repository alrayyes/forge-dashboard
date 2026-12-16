import { auditGroups } from './audit-event-label';
import type { AuditFilters } from './audit-log-query';

// How the audit log page reads and says things: its address, one status word
// per row, who asked, and the day and range lines. Pure, so it is tested
// without a browser (#7072, #7472).

export type AuditTab = 'actions' | 'requests';

// Each tab owns its filters, so switching never carries one over (#7472).
export interface AuditState {
  tab: AuditTab;
  actions: AuditFilters;
  requests: AuditFilters;
}

const defaults = (show: AuditTab): AuditFilters => ({
  show,
  groups: [],
  outcome: 'any',
  by: 'anyone',
  repo: '',
  when: '24h',
});

export function defaultState(): AuditState {
  return {
    tab: 'actions',
    actions: defaults('actions'),
    requests: defaults('requests'),
  };
}

/** True when no filter on this tab differs from its default. */
export function isDefault(f: AuditFilters): boolean {
  return (
    f.groups.length === 0 &&
    f.outcome === 'any' &&
    f.by === 'anyone' &&
    f.repo === '' &&
    f.when === '24h'
  );
}

const OUTCOMES = ['any', 'warnings', 'errors'] as const;
const BYS = ['anyone', 'you', 'automation', 'server'] as const;
// Whole owner/repo only, the shape the server's `repo` filter takes.
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const WHENS = ['1h', '24h', '7d', 'custom'] as const;
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

function wholeRepo(value: string | null): string {
  return value && REPO.test(value) ? value : '';
}

// Forge actions use the plain names, requests the same prefixed with `r_`.
function readTab(q: URLSearchParams, show: AuditTab): AuditFilters {
  const p = show === 'actions' ? '' : 'r_';
  const f = defaults(show);
  const outcome = q.get(`${p}outcome`);
  if (OUTCOMES.includes(outcome as (typeof OUTCOMES)[number])) {
    f.outcome = outcome as AuditFilters['outcome'];
  }
  // Forge actions are never worse than a warning.
  if (show === 'actions' && f.outcome === 'errors') f.outcome = 'warnings';
  f.repo = wholeRepo(q.get(`${p}repo`));
  const when = q.get(`${p}when`);
  if (WHENS.includes(when as (typeof WHENS)[number])) {
    f.when = when as AuditFilters['when'];
  }
  if (show === 'actions') {
    f.groups = q.getAll('action').filter((g) => auditGroups.includes(g));
    const by = q.get('by');
    if (BYS.includes(by as (typeof BYS)[number])) {
      f.by = by as AuditFilters['by'];
    }
  }
  if (f.when === 'custom') {
    const from = q.get(`${p}from`);
    const to = q.get(`${p}to`);
    if (from && LOCAL.test(from)) f.from = from;
    if (to && LOCAL.test(to)) f.to = to;
  }
  return f;
}

/** The state an address says; anything unknown is the default. */
export function parseAuditAddress(search: string): AuditState {
  const q = new URLSearchParams(search);
  return {
    tab: q.get('tab') === 'requests' ? 'requests' : 'actions',
    actions: readTab(q, 'actions'),
    requests: readTab(q, 'requests'),
  };
}

function writeTab(q: URLSearchParams, f: AuditFilters) {
  const p = f.show === 'actions' ? '' : 'r_';
  if (f.show === 'actions') for (const g of f.groups) q.append('action', g);
  if (f.show === 'actions' && f.by !== 'anyone') q.set('by', f.by);
  if (f.repo) q.set(`${p}repo`, f.repo);
  if (f.outcome !== 'any') q.set(`${p}outcome`, f.outcome);
  if (f.when !== '24h') q.set(`${p}when`, f.when);
  if (f.when === 'custom') {
    if (f.from) q.set(`${p}from`, f.from);
    if (f.to) q.set(`${p}to`, f.to);
  }
}

/** The query string for a state, with nothing in it that is a default. */
export function auditAddress(state: AuditState): string {
  const q = new URLSearchParams();
  if (state.tab === 'requests') q.set('tab', 'requests');
  writeTab(q, state.actions);
  writeTab(q, state.requests);
  const text = q.toString();
  return text ? `?${text}` : '';
}

export interface OutcomeView {
  label: string;
  tone: 'good' | 'warn' | 'bad' | 'neutral';
  // Each tone has its own shape, so colour never carries it alone.
  shape: 'check' | 'triangle' | 'cross' | 'tag';
}

const STATUS_WORDS: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No content',
  301: 'Moved',
  304: 'Not modified',
  400: 'Bad request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not found',
  409: 'Conflict',
  422: 'Unprocessable',
  429: 'Too many requests',
  500: 'Server error',
  502: 'Bad gateway',
  503: 'Unavailable',
};

const VIEWS = {
  good: { tone: 'good', shape: 'check' },
  warn: { tone: 'warn', shape: 'triangle' },
  bad: { tone: 'bad', shape: 'cross' },
} as const;

interface OutcomeEvent {
  type: string;
  severity: 'info' | 'warn' | 'error';
  code?: string;
  status?: number;
}

/** What a row's Outcome pill says, and how it is drawn. */
export function outcomeView(e: OutcomeEvent): OutcomeView {
  // A severity from a newer server: its raw value, neutral, never blank.
  if (!['info', 'warn', 'error'].includes(e.severity)) {
    return {
      label: e.severity || 'Unknown',
      tone: 'neutral',
      shape: 'tag',
    };
  }
  if (e.type === 'forge_call') {
    if (e.severity === 'info') return { label: 'Done', ...VIEWS.good };
    if (e.code === 'rate_limited')
      return { label: 'Rate limited', ...VIEWS.warn };
    if (e.code === 'refused') return { label: 'Refused', ...VIEWS.warn };
    return { label: 'Failed', ...VIEWS.bad };
  }
  const tone =
    e.severity === 'info' ? 'good' : e.severity === 'warn' ? 'warn' : 'bad';
  const word = e.status ? STATUS_WORDS[e.status] : undefined;
  const label = e.status
    ? [e.status, word].filter(Boolean).join(' ')
    : { info: 'Info', warn: 'Warning', error: 'Error' }[e.severity];
  return { label, ...VIEWS[tone] };
}

export type ByKind = 'user' | 'automation' | 'server' | 'account';

/** Who asked for the event: the owner, automation, the server, or an account. */
export function byOf(e: {
  type: string;
  actor?: string;
  attrs?: Record<string, string>;
}): { text: string; kind: ByKind } {
  if (e.type !== 'forge_call') {
    return { text: e.actor || 'anonymous', kind: 'account' };
  }
  const initiator = e.attrs?.initiator;
  if (!initiator) return { text: 'Server', kind: 'server' };
  if (initiator === 'user') return { text: 'You', kind: 'user' };
  // auto_merge, auto_update_branch, queued_action and merge_stack, and any
  // initiator added later: none of them is a person.
  return { text: 'Automation', kind: 'automation' };
}

/** "UTC+01:00": the zone's offset at an instant. */
export function utcOffset(zone: string, at: Date): string {
  const part = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    timeZoneName: 'longOffset',
  })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName')?.value;
  const m = /([+-]\d{2}:\d{2})$/.exec(part ?? '');
  return `UTC${m ? m[1] : '+00:00'}`;
}

const dayKeyOf = (at: Date, zone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);

// The calendar day before a YYYY-MM-DD key.
function previousDay(key: string): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const dateWords = (key: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
    .format(new Date(`${key}T00:00:00Z`))
    .replace(',', '');

/** A day group's heading: "Today" or "Yesterday" when it is, and the date. */
export function dayHeading(
  key: string,
  now: Date,
  zone: string,
): { lead: string; date: string } {
  const today = dayKeyOf(now, zone);
  let lead = '';
  if (key === today) lead = 'Today';
  else if (key === previousDay(today)) lead = 'Yesterday';
  return { lead, date: dateWords(key) };
}

const clock = (at: Date, zone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);

/** "Showing 10:14 today back to 18:47 yesterday". */
export function footerRange(
  events: { at: string }[],
  now: Date,
  zone: string,
): string {
  if (events.length === 0) return '';
  const times = events.map((e) => new Date(e.at).getTime());
  const newest = new Date(Math.max(...times));
  const oldest = new Date(Math.min(...times));
  const today = dayKeyOf(now, zone);
  const word = (at: Date) => {
    const key = dayKeyOf(at, zone);
    if (key === today) return 'today';
    if (key === previousDay(today)) return 'yesterday';
    return dateWords(key);
  };
  const a = word(newest);
  const b = word(oldest);
  return a === b
    ? `Showing ${clock(newest, zone)} back to ${clock(oldest, zone)} ${a}`
    : `Showing ${clock(newest, zone)} ${a} back to ${clock(oldest, zone)} ${b}`;
}
