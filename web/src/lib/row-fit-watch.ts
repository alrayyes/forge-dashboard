// A render fits its own rows before it returns. This fits them again whenever
// they change in place (a live CI pill) or the list does (the window, the text
// size), once per frame.
export function watchRowFits(
  list: HTMLElement,
  ...fits: ((list: HTMLElement) => void)[]
): void {
  let frame = 0;
  const later = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      for (const fit of fits) fit(list);
    });
  };
  new MutationObserver(later).observe(list, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  if (typeof ResizeObserver !== 'undefined')
    new ResizeObserver(later).observe(list);
  void document.fonts?.ready.then(later);
  later();
}
