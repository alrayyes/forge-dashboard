// What a row may claim about the facts its forge reported (behind, checks,
// merge state, auto-merge): the one rule a row's actions ask, given the
// forge's health, never its name (#3994). Moved out of the dashboard's
// script (#6994).

import {
  carriedOverLock,
  type ForgeHealthEntry,
  isReadRow,
  type RowFacts,
} from '../data/forge-lock';
import { type RowClaim, rowClaim } from '../data/row-claim';
import { el } from '../ui/dom';

export type RowClaimsDeps = {
  forges: () => readonly ForgeHealthEntry[] | undefined;
  ago: (since: string) => string;
};

export function createRowClaims({ forges, ago }: RowClaimsDeps) {
  function stateClaim(item: RowFacts): RowClaim {
    const earlier = carriedOverLock(forges(), item.forge, {
      readRow: isReadRow(item),
    });
    return rowClaim({
      kind: 'state',
      lock: earlier?.lock ?? null,
      since: earlier?.staleSince ? ago(earlier.staleSince) : undefined,
    });
  }

  // A pill that reports a forge's fact, marked as an earlier answer while the
  // forge can't be asked: the reason as its tooltip and as text for a screen
  // reader, since a tooltip is not announced.
  // One with a name of its own gets the words in that name.
  function claimed<T extends HTMLElement>(pill: T, item: { forge: string }): T {
    const claim = stateClaim(item);
    if (claim.state !== 'carried_over') return pill;
    pill.dataset.claim = claim.state;
    const { earlier } = claim;
    pill.title = pill.title ? `${pill.title}. ${earlier}` : earlier;
    const name = pill.getAttribute('aria-label');
    if (name) pill.setAttribute('aria-label', `${name} ${earlier}`);
    else pill.appendChild(el('span', 'sr-only', ` ${earlier}`));
    return pill;
  }

  return { stateClaim, claimed };
}
