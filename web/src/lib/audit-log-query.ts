import { subjectsInGroup } from './audit-event-label';
import type { components } from './data/api-schema';

// What the audit log page asks the server for, and how it reads the answer.
// Pure, so the page's behaviour is tested without a browser.

type ServerEvent = components['schemas']['ServerEvent'];

export interface AuditFilters {
  show: 'actions' | 'requests';
  // Names of the action groups; none means any.
  groups: string[];
  outcome: 'any' | 'warnings' | 'errors';
  when: '1h' | '24h' | '7d' | 'custom';
  // The local times a custom range was typed as, and the instants they mean.
  from?: string;
  to?: string;
  since?: string;
  until?: string;
}

const hour = 3_600_000;
const windows = { '1h': hour, '24h': 24 * hour, '7d': 7 * 24 * hour } as const;

// A forge action is never worse than a warning, so "errors only" would hide
// them all: it means warnings there.
function minSeverity(f: AuditFilters): 'warn' | 'error' | undefined {
  if (f.outcome === 'any') return undefined;
  return f.outcome === 'errors' && f.show !== 'actions' ? 'error' : 'warn';
}

// Action groups name forge actions only; on other rows they'd hide everything.
function actionSubjects(f: AuditFilters): string[] {
  return f.show === 'actions' ? f.groups.flatMap(subjectsInGroup) : [];
}

/** The query for one page of events. `before` is an earlier page's nextBefore. */
export function auditQuery(
  f: AuditFilters,
  now: Date,
  before?: string,
): URLSearchParams {
  const q = new URLSearchParams();
  q.set('type', f.show === 'actions' ? 'forge_call' : 'request');
  for (const s of actionSubjects(f)) q.append('subject', s);
  const severity = minSeverity(f);
  if (severity) q.set('minSeverity', severity);
  if (f.when === 'custom') {
    if (f.since) q.set('since', f.since);
    if (f.until) q.set('until', f.until);
  } else {
    q.set('since', new Date(now.getTime() - windows[f.when]).toISOString());
  }
  if (before) q.set('before', before);
  return q;
}

/** What a row's Outcome column says. */
export function outcomeOf(e: Pick<ServerEvent, 'type' | 'severity'>): string {
  if (e.type === 'forge_call') return e.severity === 'info' ? 'Done' : 'Failed';
  return { info: 'Info', warn: 'Warning', error: 'Error' }[e.severity];
}

/** Events newest first, under one heading per calendar day in `zone`. */
export function dayGroups<T extends { id: number; at: string }>(
  events: T[],
  zone: string,
): { day: string; events: T[] }[] {
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const sorted = [...events].sort(
    (a, b) => b.at.localeCompare(a.at) || b.id - a.id,
  );
  const out: { day: string; events: T[] }[] = [];
  for (const e of sorted) {
    const d = day.format(new Date(e.at));
    const last = out[out.length - 1];
    if (last?.day === d) last.events.push(e);
    else out.push({ day: d, events: [e] });
  }
  return out;
}
