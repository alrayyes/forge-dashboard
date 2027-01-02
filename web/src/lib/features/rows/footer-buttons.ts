// The controls of the details dialog's footer that are the row's components.
// The footer is built by hand and compared as markup, so each is drawn into a
// node of its own and the one element it makes is handed over to be placed. A
// build is kept or let go of once the footer knows whether it was used: Svelte
// holds on to what a mount drew until it is unmounted.

import { mount, unmount } from 'svelte';
import type {
  CloseOffer,
  DependabotOffer,
  MergeOffer,
  UpdateBranchOffer,
} from '#lib/data/offers.js';
import UpdateBranchButton from '#lib/ui/UpdateBranchButton.svelte';
import CloseButton from './CloseButton.svelte';
import DependabotButton from './DependabotButton.svelte';
import MergeButton from './MergeButton.svelte';
import QueueButton, { type QueueOffer } from './QueueButton.svelte';

type Part = { drawn: ReturnType<typeof mount> };

export function createFooterButtons() {
  // What the open footer shows, and what was built for the footer being drawn.
  let shown: Part[] = [];
  let building: Part[] = [];

  function draw(
    from: (host: HTMLElement) => ReturnType<typeof mount>,
  ): HTMLElement {
    const host = document.createElement('div');
    const drawn = from(host);
    const cell = host.firstElementChild as HTMLElement;
    building.push({ drawn });
    return cell;
  }

  // Unmounting takes the cell off the page, wherever the footer put it.
  function release(parts: Part[]) {
    for (const { drawn } of parts) void unmount(drawn);
  }

  return {
    /** The row's Merge for `offer`, as the one element it draws. The footer
     * prints a lock's reason, which a hover bubble at its edge would clip, so
     * a lock with no note and no description of its own gets an empty note,
     * which the row's component prints in plain sight. */
    merge(offer: MergeOffer): HTMLElement {
      const printed: MergeOffer =
        offer.kind === 'locked' &&
        offer.note === undefined &&
        !offer.describedBy
          ? { ...offer, note: '' }
          : offer;
      return draw((host) =>
        mount(MergeButton, { target: host, props: { offer: printed } }),
      );
    },
    /** The row's Close for `offer`, as the one element it draws. A lock with
     * no note prints its reason, as Merge's does, not behind an info button
     * the footer's edge could clip. */
    close(offer: CloseOffer): HTMLElement {
      const printed: CloseOffer =
        offer.kind === 'locked' && offer.note === undefined
          ? { ...offer, note: '' }
          : offer;
      return draw((host) =>
        mount(CloseButton, { target: host, props: { offer: printed } }),
      );
    },
    /** The row's queue button for `offer`. */
    queue(offer: QueueOffer): HTMLButtonElement {
      return draw((host) =>
        mount(QueueButton, { target: host, props: { offer } }),
      ) as HTMLButtonElement;
    },
    /** The row's Update branch for `offer`, as the one element it draws. A
     * locked one keeps its reason behind its info button, and the reason's id
     * is the same at every build. */
    updateBranch(offer: UpdateBranchOffer): HTMLElement {
      return draw((host) =>
        mount(UpdateBranchButton, {
          target: host,
          props: { offer, reasonId: 'details-update-branch-reason' },
        }),
      );
    },
    /** The row's Dependabot command for `offer`, as the one element it
     * draws: the button, or the group a locked one or the confirm step is. */
    dependabot(offer: DependabotOffer): HTMLElement {
      return draw((host) =>
        mount(DependabotButton, { target: host, props: { offer } }),
      );
    },
    /** Once the footer is known to use what it built (`used`) or to keep what
     * it had. Call it for every build. */
    settle(used: boolean) {
      if (used) {
        release(shown);
        shown = building;
      } else release(building);
      building = [];
    },
    destroy() {
      release(building);
      release(shown);
      building = [];
      shown = [];
    },
  };
}
