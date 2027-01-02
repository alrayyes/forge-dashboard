// That a forge isn't answering is said once above the list (#5127). An affected
// row carries a short marker instead of the whole sentence. These are the words
// and the tests for which row and which forge those are.

import { carriedOverLock, type ForgeHealthEntry } from './data/forge-lock';

export const EARLIER_DATA_LABEL = 'Earlier data';

// What the page header calls the app.
const PRODUCT_NAME = 'Forge Board';

// A marked row's own words for it. A held board keeps the marker after the
// forge answers again, so they stay true then, unlike the server's (#5169).
export const EARLIER_ROW_WHY =
  "This may be an earlier answer, shown because the forge hadn't answered. No action can run on this row until it updates.";

// The server gives a row it carried over this status, with the sentence that
// says why. A row waiting on something of its own has another code, and keeps
// its words.
export function isEarlierData(status?: { code?: string } | null): boolean {
  return status?.code === 'forge_unreachable';
}

type Said = { code?: string; message?: string; next?: string };
type Carried = {
  status?: Said | null;
  allowedActions?: readonly { blocked?: Said }[];
};

const isCarried = (row: Carried) =>
  isEarlierData(row.status) ||
  !!row.allowedActions?.some((a) => isEarlierData(a.blocked));

// A held row keeps the server's sentence that its forge isn't answering. Once
// the newest copy of the row says it has, the sentence is swapped for the
// marker's words (#7832). The code stays, so the row is still marked and
// locked. Answers the same row when there is nothing to swap.
export function restateRecovered<T extends object>(held: T, latest: T): T {
  const row = held as T & Carried;
  if (isCarried(latest as Carried)) return held;
  const outdated = (said?: Said | null) =>
    isEarlierData(said) && said?.message !== EARLIER_ROW_WHY;
  if (
    !outdated(row.status) &&
    !row.allowedActions?.some((a) => outdated(a.blocked))
  )
    return held;
  const restated = (said: Said) => ({
    code: said.code,
    message: EARLIER_ROW_WHY,
  });
  return {
    ...row,
    status: outdated(row.status) ? restated(row.status as Said) : row.status,
    allowedActions: row.allowedActions?.map((a) =>
      outdated(a.blocked) ? { ...a, blocked: restated(a.blocked as Said) } : a,
    ),
  };
}

// A row status the notice or banner above the list already says, so no row
// prints it again.
export function isSaidAbove(status?: { code?: string } | null): boolean {
  return isEarlierData(status) || status?.code === 'rate_limited';
}

type Row = { forge: string; status?: { code?: string } | null };

// Whether a row is marked. After a refused refresh the server gives its rows
// no forge_unreachable status (#6348), so the forge's health says it.
export function isEarlierRow(
  row: Row,
  forges: readonly ForgeHealthEntry[],
): boolean {
  if (isEarlierData(row.status)) return true;
  const hosts = forges.filter((f) => f.forge === row.forge);
  return (
    hosts.every((f) => carriedOverLock([f], row.forge) !== null) &&
    carriedOverLock(hosts, row.forge)?.lock.code === 'rate_limit_refused'
  );
}

// The forge kinds to name above the list: those of the marked pull requests,
// all that are loaded and not only the drawn ones, so a filter or a page says
// nothing new. Health decides as well, since a held board keeps its marked rows
// after the forge answers. As the server does, a kind with any host that
// answers is not named.
export function earlierForges(
  items: readonly Row[],
  forges: readonly ForgeHealthEntry[],
): string[] {
  const marked = items.filter((i) => isEarlierRow(i, forges));
  return [...new Set(marked.map((i) => i.forge))]
    .sort((a, b) => a.localeCompare(b))
    .filter((kind) => {
      const hosts = forges.filter((f) => f.forge === kind);
      return (
        hosts.length > 0 &&
        hosts.every((f) => carriedOverLock([f], kind) !== null)
      );
    });
}

// The notice for a forge the banner doesn't cover, such as one still starting
// up. Cut around the relative age so the page can tick that part alone.
export function earlierDataNotice(
  forges: readonly {
    label: string;
    staleSince?: string;
    starting?: boolean;
    reconnecting?: boolean;
    refused?: boolean;
  }[],
  ago: (iso: string) => string,
): {
  before: string;
  age?: { since: string; text: string };
  after: string;
} {
  const starting = forges.filter((f) => f.starting);
  const asked = forges.filter((f) => !f.starting && !f.refused);
  const refused = forges.filter((f) => !f.starting && f.refused);
  const missed = `${named(asked)} ${asked.length === 1 ? "isn't" : "aren't"} answering yet`;
  const reconnecting =
    starting.length > 0 && starting.every((f) => f.reconnecting);
  const verb = starting.length === 1 ? 'is' : 'are';
  const started = `${named(starting)} ${verb} ${reconnecting ? 'being read again' : 'still starting up'}`;
  // The oldest rows on screen are the ones to be careful with.
  const since = forges
    .map((f) => f.staleSince)
    .filter((s): s is string => !!s)
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const age = since ? { since, text: ago(since) } : undefined;
  const one = forges.length === 1;
  const c: NoticeFacts = {
    starting,
    asked,
    refused,
    missed,
    started,
    since,
    one,
    reconnecting,
  };
  const { before, after } =
    refused.length > 0 ? refusedNotice(c) : ownNotice(c);
  return { before, age, after };
}

type Named = readonly { label: string }[];

const named = (list: Named) => list.map((f) => f.label).join(' and ');

// What the notice is cut from: the forges by state, the stock phrases, and the
// age of the oldest rows (`since`, undefined when none is known).
type NoticeFacts = {
  starting: Named;
  asked: Named;
  refused: Named;
  missed: string;
  started: string;
  since: string | undefined;
  one: boolean;
  // Every starting forge is being read again by a running server.
  reconnecting: boolean;
};

// A forge was refused for its rate limit: its actions are open, so nothing
// here says that none can run.
function refusedNotice(c: NoticeFacts) {
  const says = [
    c.asked.length > 0 ? c.missed : '',
    `${c.refused.map((f) => `${f.label}'s`).join(' and ')} rate limit refused the last read`,
    c.starting.length > 0 ? c.started : '',
  ]
    .filter(Boolean)
    .join(', and ');
  const marked = `, so rows marked ${EARLIER_DATA_LABEL} may be an earlier answer${c.since ? ' from ' : ''}`;
  return { before: `${says}${marked}`, after: '.' };
}

// The notice with no banner: the whole sentence.
function ownNotice(c: NoticeFacts) {
  const rowsAre = `rows marked ${EARLIER_DATA_LABEL} may be an earlier answer${c.since ? ' from ' : ''}`;
  if (c.asked.length === 0) {
    // The page is the subject, so the forges are not read as at fault.
    const before = c.reconnecting
      ? `${PRODUCT_NAME} is reading ${named(c.starting)} again, so rows marked ${EARLIER_DATA_LABEL} are saved`
      : `${PRODUCT_NAME} is starting up, so rows marked ${EARLIER_DATA_LABEL} are saved`;
    return {
      before: `${before}${c.since ? ' from ' : ''}`,
      after: ` until ${named(c.starting)} ${c.one ? 'answers' : 'answer'}, and no action can run on them until then.`,
    };
  }
  return {
    before: `${c.starting.length === 0 ? c.missed : `${c.missed}, and ${c.started}`}, so ${rowsAre}`,
    after: `, and no action can run on them until ${c.one ? 'it does' : 'they do'}.`,
  };
}
