import type { Schema } from './data/api.js';
import { effectiveZone } from './time.svelte.js';

// What the milestone dialog reads and says: the address of one page of issues,
// the merge of one reply per repository into one list, and the words of the
// header. No markup and no page state, so it is tested on its own.

export type MilestoneIssuesReply = Schema<'MilestoneIssues'>;
export type MilestoneIssue = Schema<'MilestoneIssue'>;
/** What a read needs of `fetch`, so a page can hand in its own. */
export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export type MilestoneState = 'open' | 'closed';

/** One repository's milestone: the dialog makes one call for each. */
export type MilestoneTarget = {
  forge: string;
  /** `owner/name`. */
  repo: string;
  number: number;
};

export type PageRequest = {
  state: MilestoneState;
  /** Valid only with the state it came from. */
  cursor?: string | null;
  /** Reads what the server kept, with no call to the forge. */
  cached?: boolean;
  /** One to 50; the server's default is 30. */
  limit?: number;
};

export function milestoneUrl(target: MilestoneTarget, page: PageRequest) {
  const query = [`state=${page.state}`];
  if (page.cursor) query.push(`cursor=${encodeURIComponent(page.cursor)}`);
  if (page.limit) query.push(`limit=${page.limit}`);
  if (page.cached) query.push('cached=true');
  return `/api/v1/milestones/${target.forge}/${target.repo}/${target.number}/issues?${query.join('&')}`;
}

export type MilestoneRead =
  | { kind: 'ready'; reply: MilestoneIssuesReply }
  | { kind: 'signed-out' }
  /** Nothing is kept for a `cached` read, or the milestone is gone. */
  | { kind: 'missing' }
  | { kind: 'error'; message: string };

export async function readMilestonePage(
  doFetch: Fetcher,
  target: MilestoneTarget,
  page: PageRequest,
): Promise<MilestoneRead> {
  try {
    const response = await doFetch(milestoneUrl(target, page), {
      headers: { Accept: 'application/json' },
    });
    if (response.status === 401) return { kind: 'signed-out' };
    if (response.status === 404) return { kind: 'missing' };
    if (!response.ok)
      return {
        kind: 'error',
        message: `The server answered ${response.status}`,
      };
    return { kind: 'ready', reply: await response.json() };
  } catch (err) {
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : 'The read failed',
    };
  }
}

export type Merged = {
  repos: string[];
  title: string;
  state: string;
  dueOn: string | null;
  url: string | null;
  openCount: number;
  /** Null while any reply is not complete: the closed ones are not known. */
  closedCount: number | null;
  /** Every reply is the forge's read, not the board's open issues alone. */
  complete: boolean;
  /** The server vouches that nothing changed since every reply's read. */
  current: boolean;
  /** The oldest read, since the list is only as fresh as that. */
  readAt: string;
  stale: boolean;
  items: MilestoneIssue[];
  pullRequests: MilestoneIssuesReply['pullRequests'];
  /** The forge page of the milestone; one repository only. */
  moreUrl: string | null;
  /** The forge page of the milestone in each repository that gave one. */
  pages: { repo: string; url: string }[];
  /** The first description a repository gave, untrusted text; else empty. */
  description: string;
  /** How many more, different descriptions the other repositories have. */
  otherDescriptions: number;
  createdAt: string | null;
  closedAt: string | null;
};

/** Several repositories' replies as one: rows kept, counts summed. */
export function mergeReplies(replies: MilestoneIssuesReply[]): Merged {
  const first = replies[0];
  // Nothing read yet: an empty whole, not a throw on the first reply.
  if (!first)
    return {
      repos: [],
      title: '',
      state: '',
      dueOn: null,
      url: null,
      openCount: 0,
      closedCount: 0,
      complete: true,
      current: true,
      readAt: '',
      stale: false,
      items: [],
      pullRequests: {},
      moreUrl: null,
      pages: [],
      description: '',
      otherDescriptions: 0,
      createdAt: null,
      closedAt: null,
    };
  const single = replies.length === 1;
  const descriptions = [
    ...new Set(replies.flatMap((r) => r.milestone.description?.trim() || [])),
  ];
  return {
    repos: replies.map((r) => r.repo),
    title: first.milestone.title,
    state: first.milestone.state,
    dueOn: first.milestone.dueOn ?? null,
    url: single ? (first.milestone.url ?? null) : null,
    openCount: replies.reduce((n, r) => n + r.openCount, 0),
    closedCount: replies.some((r) => r.closedCount == null)
      ? null
      : replies.reduce((n, r) => n + (r.closedCount ?? 0), 0),
    complete: replies.every((r) => r.complete),
    current: replies.every((r) => r.current === true),
    readAt: replies
      .map((r) => r.readAt)
      .reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a)),
    stale: replies.some((r) => r.stale != null),
    items: replies.flatMap((r) => r.items),
    pullRequests: Object.assign({}, ...replies.map((r) => r.pullRequests)),
    moreUrl: single ? (first.moreUrl ?? null) : null,
    pages: replies.flatMap((r) =>
      r.milestone.url ? [{ repo: r.repo, url: r.milestone.url }] : [],
    ),
    description: descriptions[0] ?? '',
    otherDescriptions: Math.max(0, descriptions.length - 1),
    createdAt: first.milestone.createdAt ?? null,
    closedAt: first.milestone.closedAt ?? null,
  };
}

const DAY = 86_400_000;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The due line: "Due Dec 24", or "Overdue by 3 days" in words. */
export function dueFacts(
  dueOn: string | null | undefined,
  state: string,
  now: number = Date.now(),
): { text: string; overdue: boolean } | null {
  if (!dueOn) return null;
  const due = Date.parse(dueOn);
  if (!Number.isFinite(due)) return null;
  const days = Math.floor((now - due) / DAY);
  if (state !== 'closed' && days >= 1) {
    return { text: `Overdue by ${plural(days, 'day')}`, overdue: true };
  }
  const when = new Date(due).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return { text: `Due ${when}`, overdue: false };
}

/**
 * "Created 2 Dec", and "Closed 9 Dec" for a closed milestone, in the reader's
 * time zone. A date from another year says which.
 */
export function dateFacts(
  createdAt: string | null,
  closedAt: string | null,
  state: string,
  now: number = Date.now(),
  zone: string = effectiveZone(),
): string[] {
  const facts: string[] = [];
  const yearOf = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
  });
  const add = (word: string, iso: string | null) => {
    const at = new Date(iso ?? Number.NaN);
    if (Number.isNaN(at.getTime())) return;
    const day = at.toLocaleDateString('en-GB', {
      timeZone: zone,
      day: 'numeric',
      month: 'short',
      year: yearOf.format(at) === yearOf.format(now) ? undefined : 'numeric',
    });
    facts.push(`${word} ${day}`);
  };
  add('Created', createdAt);
  if (state === 'closed') add('Closed', closedAt);
  return facts;
}

/** "Read 4 minutes ago." The dialog says "may be out of date" beside it. */
export function readText(age: string): string {
  return `Read ${age}.`;
}

/** The repository, or how many there are. */
export function summaryOf(repos: string[]): string {
  return repos.length === 1 ? repos[0] : `${repos.length} repositories`;
}

/** The sentence under a group's list: how many are shown of how many. */
export function footerText(shown: number, total: number): string {
  return shown < total ? `Showing ${shown} of ${total}` : `${shown} shown`;
}
