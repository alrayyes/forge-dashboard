// The pills on an issue row that link to the pull requests which will close
// it, and the address that opens one of them on its page (#2082). The server
// decides which pull requests those are and builds each address; this only
// words them and reads the address back.

import type { CheckCounts } from './check-counts.js';
import type { Retyped, Schema } from './data/api.js';
import { domSafeId } from './data/pull-key.js';
import { isKnownForge } from './forges';
import { onPlainClick } from './in-app-links.js';
import { hasPillTitle, pillHoverText } from './pill-tip.js';
import { type RelatedSide, relationLabel } from './related-band.js';
import type { CiPillDraw } from './ui/ci-pill-model';
import type {
  LinkPillModel,
  PillFold,
  PillModel,
  PillRow,
} from './ui/pill-model.js';

/**
 * components.schemas.LinkedPullRequest in api/openapi.yaml, which describes the
 * fields. `forge` and `ci` stay any string, as the page handles a value it
 * doesn't know, and `checksIncomplete` may be missing, which reads as false.
 */
export type LinkedPullRequest = Omit<
  Schema<'LinkedPullRequest'>,
  'forge' | 'ci' | 'checks' | 'checksIncomplete'
> &
  Retyped<
    'LinkedPullRequest',
    {
      forge: string;
      ci: string;
      checks: CheckCounts;
      checksIncomplete?: boolean;
    }
  > &
  // The names ItemReference gives them, which those entries are made from.
  Retyped<
    'ItemReference',
    {
      /**
       * Set only on an entry that came from an issue's own details (#4271), where
       * the item may be an issue, or a pull request that is closed or merged. The
       * board's pills are always open pull requests and leave all three out.
       */
      kind?: 'issue' | 'pullRequest';
      state?: 'open' | 'closed' | 'merged';
      url?: string;
    }
  >;

/**
 * The pipeline a pill carries, drawn by the same code as the pull request's own
 * row: what to draw, the word it shows and the name it says (that word, then
 * the count in words), so the pill's name can contain the text whole.
 */
export type PillCi = {
  badge: CiPillDraw;
  label: string;
  said: string;
  /** The count drawn beside the word while a run goes ("12/44"), else none. */
  count?: string;
};

/** Draws a linked pull request's pipeline, or null when it has none to show. */
export type PillCiRenderer = (pr: LinkedPullRequest) => PillCi | null;

/** How many pills a row shows before the rest wait behind a count. */
export const SHOWN_PILLS = 2;

const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// The board's linked pull requests are all open, so only a draft says its
// state. One read from an issue's details says closed or merged as well.
const stateOf = (pr: LinkedPullRequest) =>
  pr.draft ? ' draft' : pr.state && pr.state !== 'open' ? ` ${pr.state}` : '';

// An entry from an issue's details says its state as a word after the number
// ("PR #12 · Merged"), so a pill under "Closed by" doesn't read as if it closes
// something itself (#4283). The pills on a board row carry no state and keep
// the shorter form; the Related band gives them one with withBoardState.
const stated = (pr: LinkedPullRequest) =>
  pr.kind === 'pullRequest' && pr.state !== undefined;

// A closed or merged pull request says so even when it was a draft.
const stateWord = (pr: LinkedPullRequest) => {
  const state = pr.state ?? 'open';
  if (state === 'open') return pr.draft ? 'Draft' : 'Open';
  return `${state[0].toUpperCase()}${state.slice(1)}`;
};

/**
 * The board's pills are all open pull requests, so the Related band can say
 * so: the same entries as an issue's own details give, with a state.
 */
export const withBoardState = (
  list: LinkedPullRequest[] | undefined,
): LinkedPullRequest[] | undefined =>
  list?.map((pr) => ({
    ...pr,
    kind: pr.kind ?? 'pullRequest',
    state: pr.state ?? 'open',
  }));

const nounOf = (pr: LinkedPullRequest) =>
  pr.kind === 'issue' ? 'Issue' : 'Pull request';

// A merged pull request's word is its own node so it takes the Merged colour
// (#4406); the text is the same.
const MERGED_WORD = 'Merged';
function splitMerged(text: string, pr: LinkedPullRequest) {
  return stated(pr) && pr.state === 'merged' && text.endsWith(MERGED_WORD)
    ? { before: text.slice(0, -MERGED_WORD.length), merged: MERGED_WORD }
    : { before: text, merged: undefined };
}

/** The number and state as the pill reads them, with no pipeline. */
const headOf = (pr: LinkedPullRequest, issueRepo: string) =>
  stated(pr)
    ? `PR ${numberOf(pr, issueRepo)} · ${stateWord(pr)}`
    : `${numberOf(pr, issueRepo)}${stateOf(pr)}`;

const numberOf = (pr: LinkedPullRequest, issueRepo: string) =>
  sameRepo(pr.repo, issueRepo) ? `#${pr.number}` : `${pr.repo}#${pr.number}`;

/** What the pipeline says in the pill's name: its word, the count drawn beside it, then the rest. */
const ciSaid = (ci: PillCi) =>
  ci.count
    ? `${ci.label} ${ci.count}${ci.said.slice(ci.label.length)}`
    : ci.said;

/** The word of a pipeline as the pill's text reads it. Its count is drawn for the eye only. */
const ciText = (ci: PillCi) => ci.label;

/** A row pill says its relation in words, so it needs no style of its own (#5073). */
const worded = (head: string, relation?: Relation) =>
  relation ? `${relation} ${head}` : head;

/**
 * What the pill shows: the relation, the number, and "draft" for a draft, with
 * the whole repo when it is not the issue's, then the pipeline's word and counts
 * when it has any. A row passes the relation; under a heading that already names
 * it, there is none.
 */
export function linkedPillText(
  pr: LinkedPullRequest,
  issueRepo: string,
  ci?: PillCi | null,
  relation?: Relation,
) {
  const head = worded(headOf(pr, issueRepo), relation);
  return ci ? `${head} ${ciText(ci)}` : head;
}

/**
 * The pill's accessible name. It contains the visible text (WCAG 2.5.3), with
 * each count said in words after it.
 */
export function linkedPillName(
  pr: LinkedPullRequest,
  issueRepo: string,
  ci?: PillCi | null,
  relation: Relation = 'closes',
  /** The word that leads the name in place of the relation's own ('Fixed by'). */
  lead?: string,
) {
  const head = lead
    ? `${lead} ${headOf(pr, issueRepo)}`
    : worded(headOf(pr, issueRepo), relation);
  const says = relation === 'refs' ? 'references, does not close' : relation;
  const noun = stated(pr) ? '' : `${nounOf(pr).toLowerCase()}, `;
  const shown = ci ? `${head} ${ciSaid(ci)}` : head;
  return `${shown}, ${noun}${says} this issue`;
}

/** What a pull request does to the issue its pill sits on. */
export type Relation = 'closes' | 'refs' | 'mentions';

/**
 * The pill's accessible name in the Related band: the row's relation first,
 * then the words the row's pill says, with no relation after them. One form
 * for every pill in the band (#4220).
 */
export function linkedDialogName(
  pr: LinkedPullRequest,
  issueRepo: string,
  ci?: PillCi | null,
  relation: Relation = 'closes',
  side: RelatedSide = 'issue',
  external = false,
) {
  const head = stated(pr)
    ? headOf(pr, issueRepo)
    : `${nounOf(pr)} ${numberOf(pr, issueRepo)}${stateOf(pr)}`;
  const said = ci ? ciSaid(ci) : '';
  const name = `${relationLabel(side, relation)}: ${said ? `${head} ${said}` : head}`;
  return external ? `${name}, opens on the forge in a new tab` : name;
}

/** The pill's classes. A ref and a mention are drawn like a close; their class marks which is which. */
export function linkedPillClass(pr: LinkedPullRequest, relation: Relation) {
  return [
    'linked-pr',
    pr.draft ? 'draft' : '',
    relation === 'mentions' ? 'mention-pill' : '',
    relation === 'refs' ? 'refs-pill' : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** The pill's tooltip: the item's title when known, then what it does to the issue, in a whole sentence. */
export function linkedPillTitle(
  relation: Relation,
  side: RelatedSide = 'issue',
  title?: string,
) {
  return pillHoverText(title, linkedPillLine(relation, side));
}

function linkedPillLine(relation: Relation, side: RelatedSide) {
  if (side === 'issue-outgoing')
    return relation === 'refs'
      ? 'This issue references this, it does not close it'
      : `This issue ${relation === 'closes' ? 'closes' : 'mentions'} this`;
  if (relation === 'closes') return 'Closes this issue when it merges';
  const verb = relation === 'refs' ? 'References' : 'Mentions';
  return `${verb} this issue, does not close it`;
}

const OUTGOING_WORDING: Record<Relation, string> = {
  closes: 'this issue closes',
  refs: 'this issue references',
  mentions: 'this issue mentions',
};

/** What an issue row says once before its pills. */
const LEAD_WORDING: Record<Relation, string> = {
  closes: 'Fixed by',
  refs: 'Refs',
  mentions: 'Mentions',
};

const MORE_WORDING: Record<Relation, string> = {
  closes: 'will close',
  refs: 'reference',
  mentions: 'mention',
};

/**
 * What the pill shows, cut where its nodes are: the relation word, so it alone
 * reads bold, and a cross-repo repository name, so it alone can be cut short
 * with an ellipsis. The number, the state and the pipeline stay whole, and two
 * pills from one long repo stay apart. The text and the accessible name still
 * carry the whole name.
 */
function linkedContent(
  pr: LinkedPullRequest,
  issueRepo: string,
  word: Relation | undefined,
): Pick<PillModel, 'word' | 'text' | 'repoRef' | 'tail' | 'merged'> {
  const whole = linkedPillText(pr, issueRepo, undefined, word);
  const text = word ? whole.slice(word.length) : whole;
  const ref = numberOf(pr, issueRepo);
  const number = `#${pr.number}`;
  const at = text.indexOf(ref);
  if (at >= 0 && ref.length > number.length) {
    const { before, merged } = splitMerged(text.slice(at + ref.length), pr);
    return {
      word,
      text: text.slice(0, at),
      repoRef: { repo: pr.repo, number },
      tail: before,
      merged,
    };
  }
  const { before, merged } = splitMerged(text, pr);
  return { word, text: before, merged };
}

/** A refs pill says in a tip that it does not close; a title is said there too. */
const linkedPillTipped = (pr: LinkedPullRequest, relation: Relation) =>
  relation === 'refs' || hasPillTitle(pr.title);

/** What a list row draws for the pull requests linked to one issue. */
export function linkedRow(
  issueKey: string,
  issueRepo: string,
  list: LinkedPullRequest[] | undefined,
  renderCi: PillCiRenderer,
  relation: Relation = 'closes',
  /** An issue row's: the relation said once for the row, the pipeline a glyph. */
  onIssueRow = false,
): PillRow<LinkedPullRequest> {
  const lead = onIssueRow ? LEAD_WORDING[relation] : undefined;
  const pill = (pr: LinkedPullRequest): PillModel => {
    const ci = renderCi(pr);
    const className = linkedPillClass(pr, relation);
    const name = linkedPillName(pr, issueRepo, ci, relation, lead);
    return {
      id: linkedPillId(issueKey, pr),
      className: ci && !onIssueRow ? `${className} with-ci` : className,
      name,
      title: linkedPillTitle(relation, 'issue', pr.title),
      tipped: linkedPillTipped(pr, relation),
      ...linkedContent(pr, issueRepo, onIssueRow ? undefined : relation),
      ...(onIssueRow ? { glyph: ci?.badge } : { badge: ci?.badge }),
    };
  };
  return {
    lead,
    items: list ?? [],
    limit: SHOWN_PILLS,
    expandKey: `${issueKey}:${relation}`,
    pill,
    moreName: (count) => linkedMoreName(count, relation),
  };
}

/** The accessible name of the count that opens the pills kept back. */
export function linkedMoreName(count: number, relation: Relation) {
  return `${count} more pull requests that ${MORE_WORDING[relation]} this issue`;
}

export type PullRequestAddress = {
  forge: string;
  repo: string;
  number: number;
};

/**
 * Reads `?pr=forge/owner/name/number`, the form the server writes. Null for a
 * missing or malformed one, so a stray value opens nothing.
 */
export function parsePullRequestAddress(
  search: string,
): PullRequestAddress | null {
  const value = new URLSearchParams(search).get('pr');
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
 * The plain note for an address whose pull request is nowhere to be found,
 * even with drafts and hidden ones asked for: it merged or closed since the
 * link was made, or the dashboard does not track its repo.
 */
export function missingNote(ref: PullRequestAddress) {
  return `Pull request ${ref.repo} #${ref.number} is not open any more, or this dashboard does not track it.`;
}

/** A pill's id: stable across redraws, so a closed dialog finds it again. */
export const linkedPillId = (issueKey: string, pr: LinkedPullRequest) =>
  `linked-pill-${domSafeId(`${issueKey}/${pr.forge}:${pr.repo}#${pr.number}`)}`;

/**
 * The Related band's pills for one relation of an issue: names that lead with
 * the relation. A plain click on a pill calls onFollow instead of leaving the
 * page, and the address stays a real link for a new tab. With renderCi, a pill
 * whose pull request has a pipeline carries it. With untrackedRepo, a pill for
 * a pull request in a repository the dashboard does not track, and that carries
 * its forge address, is a link to the forge in a new tab instead, so a click
 * leaves the dialog open (#4461). Null when there is nothing to show.
 */
export function linkedFold(
  issueKey: string,
  issueRepo: string,
  list: LinkedPullRequest[] | undefined,
  renderCi?: PillCiRenderer,
  onFollow?: (pr: LinkedPullRequest) => void,
  relation: Relation = 'closes',
  side: RelatedSide = 'issue',
  untrackedRepo?: (forge: string, repo: string) => boolean,
): PillFold | null {
  if (!list || list.length === 0) return null;
  const pill = (pr: LinkedPullRequest): LinkPillModel => {
    const forgeUrl =
      pr.kind !== 'issue' && untrackedRepo?.(pr.forge, pr.repo)
        ? pr.url
        : undefined;
    const ci: PillCi | null | undefined = renderCi?.(pr);
    const className = linkedPillClass(pr, relation);
    return {
      href: forgeUrl || pr.pageUrl,
      newTab: !!forgeUrl,
      wire:
        forgeUrl || !onFollow
          ? undefined
          : (link) => onPlainClick(link, () => onFollow(pr)),
      className: ci ? `${className} with-ci` : className,
      name: linkedDialogName(pr, issueRepo, ci, relation, side, !!forgeUrl),
      title: linkedPillTitle(relation, side, pr.title),
      tipped: linkedPillTipped(pr, relation),
      ...linkedContent(pr, issueRepo, undefined),
      badge: ci?.badge,
    };
  };
  return {
    key: `${issueKey}:linked:${relation}`,
    what:
      side === 'issue-outgoing'
        ? `items ${OUTGOING_WORDING[relation]}`
        : `pull requests that ${MORE_WORDING[relation]} this issue`,
    pills: list.map(pill),
  };
}
