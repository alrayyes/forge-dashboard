import type { Schema } from '../../data/api';
import { forgeLabelOf } from '../../data/forges';
import { auditSubject, otherSubjectLabel } from './audit-event-label';
import { outcomeView } from './audit-log-view';

// What the audit log's event dialog says about one event, and what "Copy
// results as JSON" holds. Pure, so both are tested without a browser (#7073).

type ServerEvent = Schema<'ServerEvent'>;

interface FieldRow {
  label: string;
  value: string;
  // The raw stored value, drawn as a code tag beside the words.
  code?: string;
}
export interface Section {
  title: 'When' | 'What' | 'Response' | 'Target' | 'Who';
  rows: FieldRow[];
}

const TYPES: Record<string, string> = {
  forge_call: 'Forge action',
  request: 'API request',
  mcp_call: 'MCP call',
  stream: 'Live stream',
  webhook: 'Webhook',
  scheduled_merge: 'Scheduled merge',
  automation: 'Automation',
  system: 'System',
  degraded: 'Degraded answer',
  auth: 'Sign-in',
};
const SEVERITIES = { info: 'Info', warn: 'Warning', error: 'Error' } as const;
const RESULTS: Record<string, string> = {
  done: 'Done',
  client_error: 'Client error',
  server_error: 'Server error',
  rate_limited: 'Rate limited',
  refused: 'Refused',
};
// The reason a failed request gave, kept by the server as these two attributes.
const RESPONSE_ATTRS = ['response_message', 'response_code'];
const KNOWN_ATTRS = ['forge', 'repo', 'number', 'initiator', ...RESPONSE_ATTRS];

function duration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

const row = (label: string, value: string, code?: string): FieldRow => ({
  label,
  value,
  code,
});

function subjectRow(type: string, subject: string): FieldRow {
  if (type === 'request') return row('Route', subject);
  const words = otherSubjectLabel(subject);
  return row('Subject', words ?? subject, words && subject);
}

function operationRows(e: ServerEvent): FieldRow[] {
  if (e.type === 'forge_call') {
    if (!e.subject) return [];
    const s = auditSubject(e.subject);
    return [row('Operation', s.label, s.known ? e.subject : undefined)];
  }
  const out: FieldRow[] = [];
  if (e.method) out.push(row('Method', e.method));
  if (e.subject) out.push(subjectRow(e.type, e.subject));
  return out;
}

function whatRows(e: ServerEvent): FieldRow[] {
  const out = [row('Type', TYPES[e.type] ?? e.type, e.type)];
  out.push(...operationRows(e));
  const outcome = outcomeView(e).label;
  if (e.status !== undefined) out.push(row('Status', outcome, `${e.status}`));
  const result = e.code ? (RESULTS[e.code] ?? outcome) : outcome;
  out.push(row('Result', result, e.code));
  out.push(
    row(
      'Severity',
      SEVERITIES[e.severity] || e.severity || 'Unknown',
      e.severity || undefined,
    ),
  );
  return out;
}

function responseRows(attrs: Record<string, string>): FieldRow[] {
  const out: FieldRow[] = [];
  if (attrs.response_message) out.push(row('Message', attrs.response_message));
  if (attrs.response_code) out.push(row('Reason code', attrs.response_code));
  return out;
}

function targetRows(attrs: Record<string, string>): FieldRow[] {
  const out: FieldRow[] = [];
  if (attrs.forge)
    out.push(row('Forge', forgeLabelOf(attrs.forge), attrs.forge));
  if (attrs.repo) out.push(row('Repository', attrs.repo));
  if (attrs.number) out.push(row('Number', attrs.number));
  for (const [name, value] of Object.entries(attrs)) {
    if (!KNOWN_ATTRS.includes(name)) out.push(row(name, value));
  }
  return out;
}

function whoRows(e: ServerEvent): FieldRow[] {
  const out: FieldRow[] = [];
  const initiator = e.attrs?.initiator;
  if (initiator) {
    const words =
      initiator === 'user' ? 'You, from this dashboard' : 'Automation';
    out.push(row('Initiator', words, initiator));
  }
  if (e.actor) out.push(row('Actor', e.actor));
  return out;
}

/** Every stored field of an event, grouped as the dialog draws it. */
export function eventSections(
  e: ServerEvent,
  when: { time: string },
): Section[] {
  const timeRows = [row('Time', when.time)];
  if (e.durationMs !== undefined)
    timeRows.push(row('Duration', duration(e.durationMs)));
  const all: Section[] = [
    { title: 'When', rows: timeRows },
    { title: 'What', rows: whatRows(e) },
    { title: 'Response', rows: responseRows(e.attrs ?? {}) },
    { title: 'Target', rows: targetRows(e.attrs ?? {}) },
    { title: 'Who', rows: whoRows(e) },
  ];
  return all.filter((s) => s.rows.length > 0);
}

const QUERY_KEYS = ['type', 'minSeverity', 'since', 'until'];

/** The results as the API returned them, with the query that asked. */
export function resultsJson(
  query: URLSearchParams,
  page: { cut: boolean; earliest?: string },
  events: ServerEvent[],
): string {
  const asked: Record<string, string> = {};
  for (const key of QUERY_KEYS) {
    const value = query.get(key);
    if (value) asked[key] = value;
  }
  const seen = new Set<number>();
  const once = events.filter((e) => !seen.has(e.id) && !!seen.add(e.id));
  return JSON.stringify(
    { query: asked, cut: page.cut, earliest: page.earliest, events: once },
    null,
    2,
  );
}

export interface ChecksTarget {
  forge: string;
  repo: string;
  number: number;
  run: number;
}

/** The checks an event with a run opens: the pull request the run belongs to. */
export function checksTargetOf(e: ServerEvent): ChecksTarget | null {
  const { forge, repo, number, run } = e.attrs ?? {};
  if (!forge || !repo || !run || !number) return null;
  if (!/^[0-9]+$/.test(run) || !/^[0-9]+$/.test(number)) return null;
  return { forge, repo, number: Number(number), run: Number(run) };
}
