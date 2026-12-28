import type { Schema } from './data/api.js';
import { domSafeId } from './data/pull-key.js';
import { isKnownForge } from './forges';
import { onPlainClick } from './in-app-links.js';
import { closedCue, stateClause } from './issue-state.js';
import { hasPillTitle, pillHoverText } from './pill-tip.js';
import { refContent } from './related-band.js';
import { numberMarks, type Range } from './search-marks.js';
import type {
  LinkPillModel,
  PillFold,
  PillModel,
  PillRow,
} from './ui/pill-model.js';

// The pills on a pull request that link to the issues it will close, and the
// address that opens one of them on the Issues page. The server decides which
// issues those are and builds each address; this only words them and reads
// the address back. The mirror of linked-pull-requests.ts, which does the same
// from an issue to its pull requests.

/**
 * components.schemas.ClosingIssue in api/openapi.yaml, which describes the
 * fields. A missing `relation` reads as closes.
 */
export type ClosingIssue = Omit<Schema<'ClosingIssue'>, 'relation'> &
  Partial<Pick<Schema<'ClosingIssue'>, 'relation'>> &
  // A refs entry is a MentionedIssue, which says what it is when the board
  // holds it.
  Pick<Schema<'MentionedIssue'>, 'kind'>;

/** What the pill points at: only an issue is closed, a ref may name either. */
const closingPillKind = (issue: ClosingIssue) =>
  issue.relation === 'refs' ? issue.kind : 'issue';

const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The number as a pill writes it: bare in the pull request's repo, else with the repo. */
export const issueNumber = (issue: ClosingIssue, prRepo: string) =>
  sameRepo(issue.repo, prRepo)
    ? `#${issue.number}`
    : `${issue.repo}#${issue.number}`;

/** What the pill shows: the relation, then the number, with the whole repo when it is not the pull request's. */
export function closingPillText(issue: ClosingIssue, prRepo: string) {
  const word = issue.relation === 'refs' ? 'Refs' : 'Closes';
  return `${word} ${issueNumber(issue, prRepo)}`;
}

/** What the pill shows in the Related band: the bare number, with the repo when it is not the pull request's. The row label says the relation. */
export const closingDialogText = (issue: ClosingIssue, prRepo: string) =>
  issueNumber(issue, prRepo);

/** The pill's accessible name in the band: the relation first, then the number it contains and where the pill goes. */
export function closingDialogName(
  issue: ClosingIssue,
  prRepo: string,
  external = false,
) {
  const number = issueNumber(issue, prRepo);
  const closed = stateClause(issue.state);
  const where = external
    ? 'opens on the forge in a new tab'
    : 'opens the issue';
  return issue.relation === 'refs'
    ? `Refs: ${number}${closed}, does not close, ${where}`
    : `Closes: ${number}${closed}, ${where}`;
}

/** The pill's class: it marks which relation, and both are drawn alike. */
export const closingPillClass = (issue: ClosingIssue) =>
  issue.relation === 'refs'
    ? 'linked-pr refs-issue'
    : 'linked-pr closing-issue';

/** The pill's accessible name. It contains the visible text (WCAG 2.5.3). */
export function closingPillName(issue: ClosingIssue, prRepo: string) {
  const text = closingPillText(issue, prRepo);
  const closed = stateClause(issue.state);
  return issue.relation === 'refs'
    ? `${text}${closed}, references, does not close, opens the issue`
    : `${text}${closed}, opens the issue`;
}

/** The pill's tooltip: the issue's title when known, then what the pill does to it, in a whole sentence. */
export const closingPillTitle = (issue: ClosingIssue) =>
  pillHoverText(
    issue.title,
    issue.relation === 'refs'
      ? 'References the issue, does not close it'
      : 'Closes the issue when it merges',
  );

export type IssueAddress = {
  forge: string;
  repo: string;
  number: number;
};

/**
 * Reads `?issue=forge/owner/name/number`, the form the server writes. Null for
 * a missing or malformed one, so a stray value opens nothing.
 */
export function parseIssueAddress(search: string): IssueAddress | null {
  const value = new URLSearchParams(search).get('issue');
  if (!value) return null;
  const parts = value.split('/');
  if (parts.length !== 4) return null;
  const [forge, owner, name, raw] = parts;
  if (!isKnownForge(forge) || !owner || !name || !/^[0-9]+$/.test(raw))
    return null;
  const number = Number(raw);
  if (number < 1) return null;
  return { forge, repo: `${owner}/${name}`, number };
}

/**
 * The listed issue an address names, or undefined. The repo matches ignoring
 * case: Forgejo's closing references are lowercased, the issue's repo is not.
 */
export function findAddressedIssue<
  T extends { forge: string; repo: string; number: number },
>(listed: T[], wanted: IssueAddress): T | undefined {
  return listed.find(
    (i) =>
      i.forge === wanted.forge &&
      i.number === wanted.number &&
      sameRepo(i.repo, wanted.repo),
  );
}

/**
 * The plain note for an address whose issue is not on the board: it was
 * closed since the link was made, the dashboard does not track its repo, or
 * the settings hide it.
 */
export function missingIssueNote(ref: IssueAddress) {
  return `Issue ${ref.repo} #${ref.number} is not open any more, is hidden by your settings, or this dashboard does not track it.`;
}

/** A pill's id: stable across redraws, so a closed dialog finds it again. */
export const closingPillId = (prKey: string, issue: ClosingIssue) =>
  `closing-pill-${issue.relation ?? 'closes'}-${domSafeId(`${prKey}/${issue.repo}#${issue.number}`)}`;

/** A refs pill says in a tip that it does not close; a title is said there too. */
const closingPillTipped = (issue: ClosingIssue) =>
  issue.relation === 'refs' || hasPillTitle(issue.title);

/** What a list row draws for one pull request's closing or refs issues. */
export function closingRow(
  prKey: string,
  prRepo: string,
  list: ClosingIssue[] | undefined,
  term = '',
): PillRow<ClosingIssue> {
  const items = list ?? [];
  const found = (issue: ClosingIssue) => numberMarks(issue.number, term);
  // The number's digits follow the last "#" of what the pill shows.
  const marks = (issue: ClosingIssue, text: string) => {
    const from = text.lastIndexOf('#') + 1;
    return found(issue).map(([a, b]): Range => [from + a, from + b]);
  };
  const pill = (issue: ClosingIssue): PillModel => ({
    id: closingPillId(prKey, issue),
    kind: closingPillKind(issue),
    marks: marks(issue, issueNumber(issue, prRepo)),
    className: closingPillClass(issue),
    name: closingPillName(issue, prRepo),
    title: closingPillTitle(issue),
    tipped: closingPillTipped(issue),
    text: issueNumber(issue, prRepo),
    closed: closedCue(issue.state),
    ref: true,
  });
  const refs = items[0]?.relation === 'refs';
  return {
    items,
    key: prKey,
    lead: refs ? 'Refs' : 'Closes',
    tone: refs ? 'muted' : 'strong',
    pill,
    matches: (issue) => found(issue).length > 0,
  };
}

/**
 * The Related band's pills for one pull request's closing or refs issues: bare
 * numbers, names that lead with the relation. With onFollow, a plain click on a
 * pill hands the issue over so the dialog can be swapped for the issue's; the
 * address stays a real link for a new tab. With untrackedRepo, a pill whose
 * repository it says the dashboard does not track is a link to the forge in a
 * new tab instead, so a click leaves the dialog open (#4461). Null when there
 * is nothing to show.
 */
export function closingFold(
  prKey: string,
  prRepo: string,
  list: ClosingIssue[] | undefined,
  onFollow?: (issue: ClosingIssue) => void,
  untrackedRepo?: (repo: string) => boolean,
): PillFold | null {
  if (!list || list.length === 0) return null;
  const pill = (issue: ClosingIssue): LinkPillModel => {
    const external = untrackedRepo?.(issue.repo) === true;
    return {
      href: external ? issue.url : issue.pageUrl,
      newTab: external,
      kind: closingPillKind(issue),
      wire:
        external || !onFollow
          ? undefined
          : (link) => onPlainClick(link, () => onFollow(issue)),
      className: closingPillClass(issue),
      name: closingDialogName(issue, prRepo, external),
      title: closingPillTitle(issue),
      tipped: closingPillTipped(issue),
      closed: closedCue(issue.state),
      ...refContent(
        issue,
        sameRepo(issue.repo, prRepo),
        closingDialogText(issue, prRepo),
      ),
    };
  };
  const relation = list[0]?.relation ?? 'closes';
  return {
    key: `${prKey}:closing:${relation}`,
    what: `issues that this pull request ${relation === 'refs' ? 'references' : 'will close'}`,
    pills: list.map(pill),
  };
}
