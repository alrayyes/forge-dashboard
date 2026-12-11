// One solid accent control per row (#6851): the action that finishes the job.
// Merge is solid when it is offered. A bot's rebase is solid when it is the
// row's main button. Update branch is solid only when none of those is, and
// outlined when one sits beside it. A greyed or locked control has no solid
// fill, so it doesn't count, but a Retry does: it is drawn as a live button.
// A bot's rebase is outlined, in the same size and slot, beside a live Merge.
// The Dependabot confirm step is drawn as the warning tint, so a row mid-confirm
// has no accent solid. That is deliberate: arming Recreate doesn't flip a fill.
import type { DependabotOffer } from './DependabotButton.svelte';
import type { MergeOffer } from './MergeButton.svelte';
import type { RenovateOffer } from './RenovateButton.svelte';

export function mergeIsSolid(offer: MergeOffer | null): boolean {
  if (!offer) return false;
  if (offer.kind === 'locked') return Boolean(offer.retry);
  return offer.kind !== 'wait';
}

function renovateIsSolid(offer: RenovateOffer | null): boolean {
  return Boolean(offer && !offer.secondary && !('lock' in offer));
}

function dependabotIsSolid(offer: DependabotOffer | null): boolean {
  if (!offer) return false;
  if (offer.kind === 'confirm') return true;
  if (offer.kind === 'single' && offer.secondary) return false;
  return 'main' in offer && offer.main.kind === 'open';
}

/** Whether a solid button already sits in the row's action bar. */
export function solidBeside(offers: {
  mergeAction: MergeOffer | null;
  renovate: RenovateOffer | null;
  dependabot: DependabotOffer | null;
  /** The rebase drawn in the status block's fix slot. */
  renovateFix: RenovateOffer | null;
  dependabotFix: DependabotOffer | null;
}): boolean {
  return (
    mergeIsSolid(offers.mergeAction) ||
    renovateIsSolid(offers.renovate) ||
    dependabotIsSolid(offers.dependabot) ||
    renovateIsSolid(offers.renovateFix) ||
    dependabotIsSolid(offers.dependabotFix)
  );
}
