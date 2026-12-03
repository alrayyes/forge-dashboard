// The controls of the details dialog's footer that are the row's components.
// The footer is built by hand and compared as markup, so each is drawn into a
// node of its own and the one element it makes is handed over to be placed. A
// build is kept or let go of once the footer knows whether it was used: Svelte
// holds on to what a mount drew until it is unmounted.

import { mount, unmount } from 'svelte';
import MergeButton, { type MergeOffer } from './MergeButton.svelte';

type Part = {
  host: HTMLElement;
  cell: HTMLElement;
  drawn: ReturnType<typeof mount>;
};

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
    building.push({ host, cell, drawn });
    return cell;
  }

  // Svelte takes down what a part drew by walking its siblings, so the cell
  // goes back among them, as it was drawn, before that.
  function release(parts: Part[]) {
    for (const { host, cell, drawn } of parts) {
      host.prepend(cell);
      void unmount(drawn);
    }
  }

  return {
    /** The row's Merge for `offer`, as the one element it draws. */
    merge(offer: MergeOffer): HTMLElement {
      return draw((host) =>
        mount(MergeButton, { target: host, props: { offer } }),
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
