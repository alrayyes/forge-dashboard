// What a row's CI, merge and link fields say to the quick filters, the
// auto-merge and refs choices and the Blocked chip. Lives in data/ because the
// row chips and the row actions read it as well as the filter bar (#5182).

import { effectiveCiOf, type Keyed } from '../live-folds.js';
import type { FilterableItem } from './filterable-item.js';
import { outsideContributor } from './outside-contributor.js';

// Whether a row shows the Blocked chip. Not while CI is pending (#418: the
// forge reports blocked until checks finish) and not while it is failing
// (#1561: the failing CI pill already says why). It stays for success and no
// CI, where a review or branch protection is what blocks. Display only: the
// quick filters read the server's own answers and are unaffected.
export function showBlockedChip(
  mergeStatus: string | undefined,
  ci: string | undefined,
): boolean {
  return mergeStatus === 'blocked' && ci !== 'pending' && ci !== 'failure';
}

// What Failing means to the filters: the effective CI's own answer, which is
// the server's where it gives one, else the raw CI state of a server that
// predates it (#1946). A watched row's live jobs stand over the snapshot, as
// they do on the row's pill and in the menu counts (#8114).
export function isFailing(item: Keyed): boolean {
  return effectiveCiOf(item).failing;
}

// The CI state a count should file a pull request under: the effective state,
// except that one failing only for a workflow held for approval waits on a
// person and counts as running, not failing (#1946).
export function ciBucket(item: FilterableItem): string | undefined {
  const { status, failing } = effectiveCiOf(item);

  return status === 'failure' && !failing ? 'pending' : status || undefined;
}

export function matchesQuickFilter(
  item: FilterableItem,
  quick: string | undefined,
): boolean {
  switch (quick) {
    case 'failing':
      return isFailing(item);
    case 'running':
      // Pending that is not only queued: the server's queuedOnly says which, so
      // Running and Queued split the pending rows between them.
      // ciBucket counts a run held for approval as running, as the Insights
      // chart does, so a count there opens the same rows (#6197).
      return ciBucket(item) === 'pending' && !effectiveCiOf(item).queuedOnly;
    case 'queued':
      return effectiveCiOf(item).queuedOnly;
    case 'passing':
      return effectiveCiOf(item).status === 'success';
    case 'cancelled':
      // The server's own word for a run that was only cancelled, the one the
      // row's Cancelled pill reads (#4331).
      return effectiveCiOf(item).status === 'cancelled';
    case 'no-checks':
      return effectiveCiOf(item).status === 'none';
    case 'ready':
      return item.readyToMerge === true;
    case 'needs-review':
      return item.needsReview === true;
    case 'review-requested':
      return item.reviewRequestedFromMe === true;
    case 'conflicting':
      // The field the row's own Conflicting pill reads, so the page holds no
      // rule of its own. A draft that conflicts still needs the conflict
      // fixed, so it is listed too (#1215).
      return item.mergeStatus === 'conflicting';
    case 'out-of-date':
      // The server's own answer, the one the row's Out of date badge reads, so
      // the page holds no copy of the rule (#4993).
      return item.outOfDate === true;
    case 'behind-base':
      // The server's own answer, the green-dependency rule behind the chip's
      // number, so the page holds no copy of the rule (#4990). The menu pills
      // count the wider navBehind fact instead. Out of date is wider still,
      // any CI. The chip only appears where
      // offerPills finds a match, so a page with none draws no chip.
      return item.greenBehindBase === true;
    default:
      return true;
  }
}

// The auto-merge choice (#1455): On keeps what the forge says is scheduled,
// Off what it says is not. A pull request it didn't say anything about is in
// neither.
export function matchesAutoMerge(
  item: FilterableItem,
  autoMerge: string | undefined,
): boolean {
  if (autoMerge === 'on') return item.autoMergeEnabled === true;
  if (autoMerge === 'off') return item.autoMergeEnabled === false;
  return true;
}

// What the refs group can be set to. 'closes' and 'refs' split a pull
// request's 'yes' in two, so only the Pull requests page offers them.
export type RefsChoice = 'yes' | 'closes' | 'refs' | 'no';

// The refs choice: 'yes' keeps a pull request that references or closes an
// issue, or an issue a pull request references or closes; 'no' keeps the
// rest. A close is the strong form of a ref, so there is one group for both
// (#3655). Inside it, 'closes' keeps a pull request that closes an issue and
// 'refs' one that only references (#8459). Nothing sent counts as no link.
export function matchesRefs(
  item: FilterableItem,
  isPR: boolean,
  value: string | undefined,
): boolean {
  if (isPR && (value === 'closes' || value === 'refs'))
    return prRelation(item) === value;
  if (value !== 'yes' && value !== 'no') return true;
  const linked = isPR
    ? (item.closesIssues?.length ?? 0) + (item.refsIssues?.length ?? 0)
    : (item.linkedPullRequests?.length ?? 0) +
      (item.referencedByPullRequests?.length ?? 0);
  return value === 'yes' ? linked > 0 : linked === 0;
}

// The strongest thing a pull request says about an issue, if anything.
function prRelation(item: FilterableItem): 'closes' | 'refs' | undefined {
  if (item.closesIssues?.length) return 'closes';
  if (item.refsIssues?.length) return 'refs';
  return undefined;
}

// The From choice: 'outside' keeps what a row marks as an outside contributor's
// (#8048), so the filter and the chip cannot disagree. Any other pick keeps
// everything.
export function matchesFrom(
  item: FilterableItem,
  value: string | undefined,
): boolean {
  if (value !== 'outside') return true;
  return outsideContributor(item) !== null;
}

// The Blocked choice on the Issues page: 'blocked' keeps the issues something
// open blocks, 'can-start' the ones nothing does. The chip draws from the same
// blockedBy, so the two cannot disagree (#8047). Any other pick keeps all.
export function matchesBlocked(
  item: FilterableItem,
  value: string | undefined,
): boolean {
  if (value !== 'blocked' && value !== 'can-start') return true;
  return (item.blockedBy !== undefined) === (value === 'blocked');
}

// How each refs choice reads, on its button and in the active-filter chip.
export function refsChoiceLabel(isPR: boolean, value: RefsChoice): string {
  if (isPR)
    return {
      yes: 'References an issue',
      closes: 'Closes an issue',
      refs: 'Refs an issue without closing it',
      no: 'References no issue',
    }[value];
  return value === 'yes'
    ? 'Has a referencing pull request'
    : 'No referencing pull request';
}

// The short text on a refs button, so Any and both choices share one row on a
// phone. The full text from refsChoiceLabel is the accessible name.
export function refsChoiceShort(isPR: boolean, value: RefsChoice): string {
  if (isPR)
    return {
      yes: 'Has issue',
      closes: 'Closes',
      refs: 'Refs only',
      no: 'No issue',
    }[value];
  return value === 'yes' ? 'Has PR' : 'No PR';
}
