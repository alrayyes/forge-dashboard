import type { Schema } from '../../data/api';
import { auditGroups, subjectsInGroup } from './audit-event-label';
import type { AuditFilters } from './audit-log-query';

// What each audit log filter would keep, as the server counts it over every
// event it holds, and how the page reads those counts. Pure, so the narrowing
// is tested without a browser.

export type AuditFacets = Schema<'ServerEventFacets'>;

export type FacetsRead =
  | { kind: 'ready'; facets: AuditFacets }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string };

type Fetcher = (url: string) => Promise<Response>;

const lists = ['severity', 'subject', 'initiator', 'repo', 'window'] as const;

/** Reads the counts for a query. Never throws: a failure is a result. */
export async function readAuditFacets(
  query: URLSearchParams,
  fetcher: Fetcher = (url) => fetch(url),
): Promise<FacetsRead> {
  try {
    const res = await fetcher(`/api/v1/server-events/facets?${query}`);
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) {
      let message = `The filter counts could not be read (${res.status}).`;
      try {
        const body = (await res.json()) as Partial<Schema<'Error'>>;
        if (body.error) message = body.error;
      } catch {
        // Keep the status text.
      }
      return { kind: 'error', message };
    }
    const body = (await res.json()) as Partial<AuditFacets>;
    if (!lists.every((k) => Array.isArray(body[k]))) {
      return { kind: 'error', message: 'The filter counts were not readable.' };
    }
    return { kind: 'ready', facets: body as AuditFacets };
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Each choice's count, ready for the pills. A value with none counts 0. */
export interface AuditCounts {
  outcome: Record<AuditFilters['outcome'], number>;
  // "Any" of the Event group; the named groups are in `group`.
  anyGroup: number;
  group: Record<string, number>;
  by: Record<AuditFilters['by'], number>;
  when: Record<'1h' | '24h' | '7d', number>;
  // Every repository the server counted, by its recorded name.
  repo: Record<string, number>;
}

const automation = [
  'auto_merge',
  'auto_update_branch',
  'queued_action',
  'merge_stack',
];

export function auditCounts(facets: AuditFacets): AuditCounts {
  const of = (list: AuditFacets['severity']) =>
    new Map(list.map((e) => [e.value, e.count]));
  const sum = (m: Map<string, number>, keys: Iterable<string>) => {
    let n = 0;
    for (const k of keys) n += m.get(k) ?? 0;
    return n;
  };
  const total = (m: Map<string, number>) => sum(m, m.keys());
  const severity = of(facets.severity);
  const subject = of(facets.subject);
  const initiator = of(facets.initiator);
  const window = of(facets.window);
  return {
    outcome: {
      any: total(severity),
      warnings: sum(severity, ['warn', 'error']),
      errors: sum(severity, ['error']),
    },
    anyGroup: total(subject),
    group: Object.fromEntries(
      auditGroups.map((g) => [g, sum(subject, subjectsInGroup(g))]),
    ),
    by: {
      anyone: total(initiator),
      you: sum(initiator, ['user']),
      automation: sum(initiator, automation),
      server: sum(initiator, ['none']),
    },
    when: {
      '1h': window.get('1h') ?? 0,
      '24h': window.get('24h') ?? 0,
      '7d': window.get('7d') ?? 0,
    },
    repo: Object.fromEntries(facets.repo.map((e) => [e.value, e.count])),
  };
}

/**
 * What Target lists: the repositories with events under the other filters, the
 * chosen one whatever it matches, and the names left out for matching nothing.
 * `known` is every repository the page can name; the counts may add more.
 * `counts` comes back keyed by the name as listed.
 */
export function targetChoices(
  known: string[],
  counts: Record<string, number>,
  chosen: string,
): { names: string[]; leftOut: string[]; counts: Record<string, number> } {
  const byCase = new Map<string, string>();
  for (const n of [
    ...known,
    ...Object.keys(counts),
    ...(chosen ? [chosen] : []),
  ]) {
    if (!byCase.has(n.toLowerCase())) byCase.set(n.toLowerCase(), n);
  }
  const has = new Set<string>();
  const byName: Record<string, number> = {};
  for (const [n, c] of Object.entries(counts)) {
    if (c > 0) has.add(n.toLowerCase());
    const shown = byCase.get(n.toLowerCase()) ?? n;
    byName[shown] = (byName[shown] ?? 0) + c;
  }
  if (chosen) has.add(chosen.toLowerCase());
  const sorted = [...byCase.entries()].sort((a, b) =>
    a[1].localeCompare(b[1], undefined, { sensitivity: 'base' }),
  );
  return {
    names: sorted.filter(([k]) => has.has(k)).map(([, n]) => n),
    leftOut: sorted.filter(([k]) => !has.has(k)).map(([, n]) => n),
    // By the name as listed, whatever case the events recorded.
    counts: byName,
  };
}
