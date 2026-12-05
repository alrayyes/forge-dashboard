import type { Schema } from './data/api.js';
import { isKnownForge } from './forges';
import { closedCue, stateClause } from './issue-state.js';
import { hasPillTitle, pillHoverText } from './pill-tip.js';
import { isPlainClick } from './plain-click.js';
import { refContent } from './related-band.js';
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
  Partial<Pick<Schema<'ClosingIssue'>, 'relation'>>;

/** How many pills a row shows before the rest wait behind a count. */
export const SHOWN_PILLS = 2;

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
  `closing-pill-${issue.relation ?? 'closes'}-${prKey}-${issue.repo}-${issue.number}`.replace(
    /[^A-Za-z0-9_-]/g,
    '-',
  );

/** A refs pill says in a tip that it does not close; a title is said there too. */
const closingPillTipped = (issue: ClosingIssue) =>
  issue.relation === 'refs' || hasPillTitle(issue.title);

/** The accessible name of the count that opens the pills kept back. */
const closingMoreName = (count: number, list: ClosingIssue[]) =>
  `${count} more issues that this pull request ${list[0]?.relation === 'refs' ? 'references' : 'will close'}`;

/** What a list row draws for one pull request's closing or refs issues. */
export function closingRow(
  prKey: string,
  prRepo: string,
  list: ClosingIssue[] | undefined,
): PillRow<ClosingIssue> {
  const items = list ?? [];
  const pill = (issue: ClosingIssue): PillModel => ({
    id: closingPillId(prKey, issue),
    className: closingPillClass(issue),
    name: closingPillName(issue, prRepo),
    title: closingPillTitle(issue),
    tipped: closingPillTipped(issue),
    text: closingPillText(issue, prRepo),
    closed: closedCue(issue.state),
  });
  return {
    items,
    limit: SHOWN_PILLS,
    expandKey: prKey,
    pill,
    moreName: (count) => closingMoreName(count, items),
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
      wire:
        external || !onFollow
          ? undefined
          : (link) =>
              link.addEventListener('click', (event) => {
                if (!isPlainClick(event)) return;
                event.preventDefault();
                onFollow(issue);
              }),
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
