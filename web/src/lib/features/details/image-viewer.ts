// The link an embedded image sits in, when a click on it should open the image
// viewer (#3414). A plain click opens it; a modified click (new tab, new
// window, download) keeps the link's own behaviour, so it answers none.
export function imageOpener(event: MouseEvent): HTMLAnchorElement | null {
  if (
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    event.altKey ||
    !(event.target instanceof Element)
  ) {
    return null;
  }
  // The "View larger" button after a capped image acts as the image's link.
  const expand = event.target.closest('button.md-expand');
  const link =
    expand?.previousElementSibling instanceof HTMLAnchorElement
      ? expand.previousElementSibling
      : event.target.closest('a');
  const img = link?.firstElementChild;
  return link &&
    img instanceof HTMLImageElement &&
    img.classList.contains('md-image') &&
    link.childNodes.length === 1
    ? link
    : null;
}
