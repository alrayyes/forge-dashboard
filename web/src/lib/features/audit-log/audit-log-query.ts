import type { components } from '../../data/api-schema';
import { effectiveZone } from '../../time.svelte.ts';
import { subjectsInGroup } from './audit-event-label';
import { zonedInstant } from './zoned-instant';

// What the audit log page asks the server for, and how it reads the answer.
// Pure, so the page's behaviour is tested without a browser.

type ServerEvent = components['schemas']['ServerEvent'];

export interface AuditFilters {
  show: 'actions' | 'requests';
  // Names of the action groups; none means any.
  groups: string[];
  outcome: 'any' | 'warnings' | 'errors';
  // Who asked: forge actions only. Automation is the four automation
  // initiators, Server the events with none (#7571).
  by: 'anyone' | 'you' | 'automation' | 'server';
  // A whole owner/repo chosen from the list, or '' for any (#7570).
  repo: string;
  when: '1h' | '24h' | '7d' | 'custom';
  // The local times a custom range was typed as. The instants they mean are
  // worked out in one place, `rangeInstant`, so the address, a reload and the
  // inputs all read the same range.
  from?: string;
  to?: string;
}

/** The instant a typed `YYYY-MM-DDTHH:mm` means in the Settings zone (#7473). */
export function rangeInstant(local: string, zone = effectiveZone()): string {
  return zonedInstant(local, zone).toISOString();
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

const initiators = {
  anyone: [],
  you: ['user'],
  automation: [
    'auto_merge',
    'auto_update_branch',
    'queued_action',
    'merge_stack',
  ],
  server: ['none'],
} as const;

// Requests record no initiator, and the server refuses the pair.
function initiatorValues(f: AuditFilters): readonly string[] {
  return f.show === 'actions' ? initiators[f.by] : [];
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
  for (const i of initiatorValues(f)) q.append('initiator', i);
  if (f.repo) q.set('repo', f.repo);
  const severity = minSeverity(f);
  if (severity) q.set('minSeverity', severity);
  if (f.when === 'custom') {
    if (f.from) q.set('since', rangeInstant(f.from));
    if (f.to) q.set('until', rangeInstant(f.to));
  } else {
    q.set('since', new Date(now.getTime() - windows[f.when]).toISOString());
  }
  if (before) q.set('before', before);
  return q;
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
