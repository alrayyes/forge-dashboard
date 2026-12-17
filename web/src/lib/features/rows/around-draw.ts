// Around one draw of the pull request list: a locked row's unlock is watched
// from before it, and the chips are fitted before anything reads the new
// rows' places: keepFocusAcross puts the reader back as soon as the draw
// returns, and a wrap found a frame later would move the rows under them
// (#4971). Dashboard.svelte passes in the pieces it owns.
export type AroundDrawPage<W> = {
  unlock: {
    before: (container: HTMLElement) => W;
    after: (container: HTMLElement, watch: W) => void;
    drawn: (container: HTMLElement) => void;
  };
  fitChips: (container: HTMLElement) => void;
  renderEarlierData: () => void;
};

export function createAroundDraw<W>(page: AroundDrawPage<W>) {
  return (isPR: boolean, container: HTMLElement) => {
    if (!isPR) return () => {};
    const watch = page.unlock.before(container);
    return () => {
      page.fitChips(container);
      page.unlock.after(container, watch);
      page.unlock.drawn(container);
      page.renderEarlierData();
    };
  };
}
