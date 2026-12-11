// That a forge isn't answering is said once above the list (#5127). An affected
// row carries a short marker instead of the whole sentence. These are the words
// and the tests for which row and which forge those are.

import { carriedOverLock, type ForgeHealthEntry } from './forge-lock';

export const EARLIER_DATA_LABEL = 'Earlier data';

// What the page header calls the app.
const PRODUCT_NAME = 'Forge Board';

// The server gives a row it carried over this status, with the sentence that
// says why. A row waiting on something of its own has another code, and keeps
// its words.
export function isEarlierData(status?: { code?: string } | null): boolean {
  return status?.code === 'forge_unreachable';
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

// The line the unreachable banner adds. The banner already names the forge and
// the age of the rows, so this says neither.
export const EARLIER_DATA_BANNER_LINE = `Rows marked ${EARLIER_DATA_LABEL} may be an earlier answer, and no action can run on them while this lasts.`;

// The same where the rows' actions are still open.
export const EARLIER_DATA_REFUSED_BANNER_LINE = `Rows marked ${EARLIER_DATA_LABEL} may be an earlier answer.`;

// The notice for a forge the banner doesn't cover, such as one still starting
// up. Cut around the relative age so the page can tick that part alone. Beside
// a banner that already carries the sentence it only names the other forge.
export function earlierDataNotice(
  forges: readonly {
    label: string;
    staleSince?: string;
    starting?: boolean;
    refused?: boolean;
  }[],
  ago: (iso: string) => string,
  besideBanner = false,
): {
  before: string;
  age?: { since: string; text: string };
  after: string;
} {
  const starting = forges.filter((f) => f.starting);
  const asked = forges.filter((f) => !f.starting && !f.refused);
  const refused = forges.filter((f) => !f.starting && f.refused);
  const missed = `${named(asked)} ${asked.length === 1 ? "isn't" : "aren't"} answering yet`;
  const started = `${named(starting)} ${starting.length === 1 ? 'is' : 'are'} still starting up`;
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
    rows: `${one ? 'its' : 'their'} rows are from `,
  };
  const { before, after } =
    refused.length > 0
      ? refusedNotice(c, besideBanner)
      : besideBanner
        ? besideNotice(c)
        : ownNotice(c);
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
  rows: string;
};

// A forge was refused for its rate limit: its actions are open, so nothing
// here says that none can run.
function refusedNotice(c: NoticeFacts, besideBanner: boolean) {
  const says = [
    c.asked.length > 0 ? c.missed : '',
    `${c.refused.map((f) => `${f.label}'s`).join(' and ')} rate limit refused the last read`,
    c.starting.length > 0 ? c.started : '',
  ]
    .filter(Boolean)
    .join(', and ');
  const marked = `, so rows marked ${EARLIER_DATA_LABEL} may be an earlier answer${c.since ? ' from ' : ''}`;
  const beside = c.since ? `, and ${c.rows}` : '';
  return { before: `${says}${besideBanner ? beside : marked}`, after: '.' };
}

// Beside a banner that already says it: only the other forge is named. A
// starting forge was not asked, so it is never said to be failing.
function besideNotice(c: NoticeFacts) {
  const says =
    c.asked.length === 0
      ? `${c.started} too`
      : c.starting.length === 0
        ? `${c.missed} either`
        : `${c.missed} either, and ${c.started}`;
  return { before: `${says}${c.since ? `, and ${c.rows}` : ''}`, after: '.' };
}

// The notice with no banner: the whole sentence.
function ownNotice(c: NoticeFacts) {
  const rowsAre = `rows marked ${EARLIER_DATA_LABEL} may be an earlier answer${c.since ? ' from ' : ''}`;
  if (c.asked.length === 0) {
    // The page is the subject, so the forges are not read as at fault.
    return {
      before: `${PRODUCT_NAME} is starting up, so rows marked ${EARLIER_DATA_LABEL} are saved${c.since ? ' from ' : ''}`,
      after: ` until ${named(c.starting)} ${c.one ? 'answers' : 'answer'}, and no action can run on them until then.`,
    };
  }
  return {
    before: `${c.starting.length === 0 ? c.missed : `${c.missed}, and ${c.started}`}, so ${rowsAre}`,
    after: `, and no action can run on them until ${c.one ? 'it does' : 'they do'}.`,
  };
}
