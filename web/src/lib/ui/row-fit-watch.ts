// A render fits its own rows before it returns. This fits them again whenever
// they change in place (a live CI pill), the list does (the window, the text
// size) or a font arrives, once per frame. Returns what stops it.
export function watchRowFits(
  list: HTMLElement,
  ...fits: ((list: HTMLElement) => void)[]
): () => void {
  let frame = 0;
  let stopped = false;
  const later = () => {
    if (stopped) return;
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      for (const fit of fits) fit(list);
    });
  };
  const changes = new MutationObserver(later);
  changes.observe(list, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  const sized =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(later) : null;
  sized?.observe(list);
  // A font nothing preloads is asked for only once a row draws it, after
  // fonts.ready has settled, and it changes widths without resizing the list.
  document.fonts?.addEventListener('loadingdone', later);
  void document.fonts?.ready.then(later);
  later();
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    changes.disconnect();
    sized?.disconnect();
    document.fonts?.removeEventListener('loadingdone', later);
  };
}

// The rows' two watches, both stopped by the signal: each row is fitted again
// when it changes, and `changed` runs when a resize turns what `layout` reads.
export function watchRows(
  list: HTMLElement,
  signal: AbortSignal,
  refit: (list: HTMLElement) => void,
  { layout, changed }: { layout: () => string; changed: () => void },
) {
  signal.addEventListener('abort', watchRowFits(list, refit));
  if (typeof ResizeObserver === 'undefined') return;
  let was = '';
  const sized = new ResizeObserver(() => {
    const now = layout();
    if (now === was) return;
    was = now;
    changed();
  });
  sized.observe(list);
  signal.addEventListener('abort', () => sized.disconnect());
}
