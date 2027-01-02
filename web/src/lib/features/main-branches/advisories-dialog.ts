import type { CodeScanningAlert } from '#lib/data/code-scanning-alerts.js';
import type { SecretAlert } from '#lib/data/secret-alerts.js';
import type { VulnerabilityReport } from '#lib/data/vulnerability-reports.js';
import type { Query, Schema } from '../../data/api.js';
import {
  advisoryFactsOf,
  advisorySourceLabelOf,
  forgeLabelOf,
  ownOf,
} from '../../data/forges';
import { type RetryOpts, retryRestartRead } from '../../data/read-retry.js';
import {
  type Advisories,
  type AdvisoryWords,
  advisoryPill,
  advisoryWordsFor,
  ago,
  NEUTRAL_ADVISORY_WORDS,
  sourceNameOr,
} from '../../main-branches';

// Pure helpers for the advisories dialog: the shapes the endpoint returns,
// the severity filter, and the text the list and detail views print.

export type AdvisorySeverity = Schema<'AdvisorySeverity'>;
export type AdvisoryEPSS = Schema<'AdvisoryEPSS'>;
export type AdvisoryItem = Schema<'AdvisoryItem'>;
export type AdvisoryList = Schema<'AdvisoryList'>;

export type ShowFilter = 'all' | 'leaked' | 'reported' | AdvisorySeverity;

export type AdvisoryRead =
  | { kind: 'ready'; list: AdvisoryList }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string };

const LEVELS: AdvisorySeverity[] = ['critical', 'high', 'medium', 'low'];

export function severityCounts(
  items: AdvisoryItem[],
): Record<AdvisorySeverity, number> {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const item of items) {
    if ((LEVELS as string[]).includes(item.severity ?? '')) {
      counts[item.severity as AdvisorySeverity] += 1;
    }
  }
  return counts;
}

// What stays the same across reads: the advisory's own id where the server
// sends one (its number may then be only a place in the list), else the
// alert's number.
export const keyOf = (i: AdvisoryItem): string => i.id ?? String(i.number);

// One row of the dialog's list: any kind of alert.
export type AlertRow =
  | { kind: 'secret'; key: string; alert: SecretAlert }
  | { kind: 'report'; key: string; report: VulnerabilityReport }
  | { kind: 'code'; key: string; alert: CodeScanningAlert }
  | { kind: 'advisory'; key: string; item: AdvisoryItem };

function severityOf(row: AlertRow): string | undefined {
  if (row.kind === 'report') return row.report.severity;
  if (row.kind === 'code') return row.alert.severity;
  return row.kind === 'advisory' ? row.item.severity : undefined;
}

// A leaked secret comes before any severity, an alert with none after all.
function urgency(row: AlertRow): number {
  if (row.kind === 'secret') return -1;
  const level = (LEVELS as string[]).indexOf(severityOf(row) ?? '');
  return level < 0 ? LEVELS.length : level;
}

// Every alert in one list, the most urgent first. The sort is stable, so inside
// one severity reports come before code findings before advisories, and each
// kind keeps the order it arrived in.
export function alertRows(
  secrets: readonly SecretAlert[],
  reports: readonly VulnerabilityReport[],
  codeAlerts: readonly CodeScanningAlert[],
  advisories: readonly AdvisoryItem[],
): AlertRow[] {
  const rows: AlertRow[] = [
    ...secrets.map((alert) => ({
      kind: 'secret' as const,
      key: `secret-${alert.number}`,
      alert,
    })),
    ...reports.map((report) => ({
      kind: 'report' as const,
      key: report.id,
      report,
    })),
    ...codeAlerts.map((alert) => ({
      kind: 'code' as const,
      key: `code-${alert.number}`,
      alert,
    })),
    ...advisories.map((item) => ({
      kind: 'advisory' as const,
      key: keyOf(item),
      item,
    })),
  ];
  return rows.sort((a, b) => urgency(a) - urgency(b));
}

export function filterRows(rows: AlertRow[], filter: ShowFilter): AlertRow[] {
  if (filter === 'all') return rows;
  if (filter === 'leaked') return rows.filter((r) => r.kind === 'secret');
  if (filter === 'reported') return rows.filter((r) => r.kind === 'report');
  return rows.filter((r) => severityOf(r) === filter);
}

export function showCounts(rows: AlertRow[]): Record<ShowFilter, number> {
  const count = (filter: ShowFilter) => filterRows(rows, filter).length;
  return {
    all: rows.length,
    leaked: count('leaked'),
    reported: count('reported'),
    critical: count('critical'),
    high: count('high'),
    medium: count('medium'),
    low: count('low'),
  };
}

export interface Chip {
  kind: 'package' | 'scope' | 'relationship';
  text: string;
  detail?: string;
}

export function chipsOf(item: AdvisoryItem): Chip[] {
  const chips: Chip[] = [];
  if (item.package) {
    chips.push({
      kind: 'package',
      text: item.package,
      detail: item.ecosystem ?? '',
    });
  }
  if (item.scope) chips.push({ kind: 'scope', text: item.scope });
  if (item.relationship) {
    chips.push({ kind: 'relationship', text: item.relationship });
  }
  return chips;
}

export function referenceLinks(
  refs: string[] | undefined,
): { url: string; host: string }[] {
  const links: { url: string; host: string }[] = [];
  for (const url of refs ?? []) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        links.push({ url, host: parsed.host });
      }
    } catch {
      // Not a URL: leave it out.
    }
  }
  return links;
}

export function cvssBand(score: number): string {
  if (score >= 9) return 'Critical';
  if (score >= 7) return 'High';
  if (score >= 4) return 'Medium';
  if (score > 0) return 'Low';
  return 'None';
}

function ordinal(n: number): string {
  const rest = n % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function epssText(epss: AdvisoryEPSS): string {
  const pct = epss.percentage * 100;
  const shown = pct < 0.01 ? 'under 0.01%' : `${pct.toFixed(2)}%`;
  return `${shown} (${ordinal(Math.round(epss.percentile * 100))} percentile)`;
}

type Fetcher = (url: string) => Promise<Response>;

export async function readAdvisoryList(
  forge: string,
  fullName: string,
  fetcher: Fetcher = (url) => fetch(url),
  options: { refresh?: boolean; retry?: RetryOpts } = {},
): Promise<AdvisoryRead> {
  const query = new URLSearchParams({
    forge,
    fullName,
  } satisfies Query<'/api/v1/main-branches/advisories'>);
  if (options.refresh)
    query.set(
      'refresh' satisfies keyof Query<'/api/v1/main-branches/advisories'>,
      'true',
    );
  try {
    const url = `/api/v1/main-branches/advisories?${query}`;
    // The dialog's own read waits out a restart (#7471); a hover's warm read
    // does not.
    const res = options.retry
      ? await retryRestartRead(() => fetcher(url), options.retry)
      : await fetcher(url);
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) {
      let message = `The advisories could not be read (${res.status}).`;
      try {
        const body = (await res.json()) as Partial<Schema<'Error'>>;
        if (body.error) message = body.error;
      } catch {
        // Keep the status text.
      }
      return { kind: 'error', message };
    }
    return { kind: 'ready', list: (await res.json()) as AdvisoryList };
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

// The words that differ by where a list's advisories come from: Dependabot
// alerts, OSV matches against lock files, or a source this page has no words
// for. Keyed by the advisory source, never by the forge's name. The source's own
// name is the one the server sent, so it is passed in, not written here.
type SourceWords = ReturnType<typeof neutralWords>;
const WORDS_BY_SOURCE: Record<
  string,
  (sourceLabel: string, forgeLabel: string) => SourceWords
> = {
  osv: (sourceLabel) => ({
    linkName: sourceLabel || 'the advisory',
    foundIn: 'Found in',
    fileLabel: 'Lock file',
    dateWord: 'Published',
    // OSV lists a fix per branch, so these are the versions that fix it
    // somewhere, not only on the installed version's branch.
    patchedLabel: 'Fixed in',
    empty: `No known advisories. ${sourceNameOr(sourceLabel)} lists none for the packages in this repository’s lock files.`,
  }),
  dependabot: (sourceLabel, forgeLabel) => ({
    linkName: forgeLabel,
    foundIn: 'Detected in',
    fileLabel: 'Detected in',
    dateWord: 'Opened',
    patchedLabel: 'Patched in',
    empty: sourceLabel
      ? `No open advisories. ${sourceLabel} reports none for this repository.`
      : 'No open advisories for this repository.',
  }),
};

function neutralWords() {
  return {
    linkName: 'the advisory',
    foundIn: 'Found in',
    fileLabel: 'Found in',
    dateWord: 'Opened',
    patchedLabel: 'Fixed in',
    empty: 'No known advisories for this repository.',
  };
}

export function forgeWords(forge: string) {
  const source = advisoryFactsOf(forge)?.source ?? '';
  const words = ownOf(WORDS_BY_SOURCE, source);
  return words
    ? words(advisorySourceLabelOf(forge), forgeLabelOf(forge))
    : neutralWords();
}

// Why a list could not be read, in the words of the source it came from. A
// reason the source has no sentence for gets its `otherwise`.
const UNREADABLE_BY_SOURCE: Record<
  string,
  {
    reasons: Record<
      string,
      (sourceLabel: string, forgeLabel: string) => string
    >;
    otherwise: string;
  }
> = {
  osv: {
    otherwise:
      'The dashboard found no lock file it reads on the default branch, so nothing was checked.',
    reasons: {
      not_enabled: (source, forge) =>
        `Advisories are switched off for ${forge} repositories. Set OSV_ADVISORIES=on to check lock files against ${sourceNameOr(source)}; the package names and versions in them are sent to api.osv.dev.`,
      failed: (s) =>
        `${sourceNameOr(s)} could not be reached, the forge did not answer, or a lock file could not be read or is over 8 megabytes. Try again in a moment.`,
      too_many: () =>
        'A lock file lists more packages, or the repository matches more advisories, than the dashboard reads in one go.',
    },
  },
};

export function unreadableText(
  forge: string,
  reason: string | undefined,
): string {
  const source = advisoryFactsOf(forge)?.source;
  const sourceLabel = advisorySourceLabelOf(forge);
  const own = source ? ownOf(UNREADABLE_BY_SOURCE, source) : undefined;
  if (own) {
    const text = reason ? ownOf(own.reasons, reason) : undefined;
    return text ? text(sourceLabel, forgeLabelOf(forge)) : own.otherwise;
  }
  const words = advisoryWordsFor(forge);
  const known = words.reasons as Record<string, AdvisoryWords>;
  const said = reason ? ownOf(known, reason) : undefined;
  if (said) return said(forgeLabelOf(forge), sourceLabel);
  return words === NEUTRAL_ADVISORY_WORDS
    ? 'The forge did not answer the read.'
    : `${forgeLabelOf(forge)} did not answer the read.`;
}

// Whether two reads say the same thing. The read time and the failed flag are
// left out: a refresh that found nothing new must not redraw the list, and the
// flag is shown by the older line, not by the rows.
export function sameContent(a: AdvisoryList, b: AdvisoryList): boolean {
  const key = (l: AdvisoryList) =>
    JSON.stringify({ ...l, readAt: undefined, refreshFailed: undefined });
  return key(a) === key(b);
}

// The line under a list that a refresh could not replace. The server states
// the facts (refreshFailed, readAt); the words are this page's.
export function olderNote(
  readAt: string | undefined,
  now = Date.now(),
): string {
  const when = readAt ? ago(readAt, now) : '';
  return when
    ? `Couldn't refresh. Showing the list read ${when}.`
    : "Couldn't refresh. Showing the last list that was read.";
}

// The line beside Refresh: when the list on show was read, or why it is old.
export function listNote(list: AdvisoryList, now = Date.now()): string {
  if (list.refreshFailed) return olderNote(list.readAt, now);
  const when = list.readAt ? ago(list.readAt, now) : '';
  return when ? `Read ${when}.` : '';
}

// The line under the title: what the list says once it is here, so the header
// and the rows agree after a refresh, else the row's own count.
export function summaryOf(
  row: Advisories | undefined,
  list: AdvisoryList | null,
): string {
  if (list?.state === 'known') {
    const counts = severityCounts(list.advisories);
    const highest = LEVELS.find((l) => counts[l] > 0);
    const n = list.advisories.length;
    if (n === 0 && !list.partial) return 'No open advisories';
    return (
      advisoryPill({
        state: 'known',
        count: n,
        highest,
        partial: list.partial,
        url: list.url,
      })?.text ?? ''
    );
  }
  return row ? (advisoryPill(row)?.text ?? '') : '';
}
