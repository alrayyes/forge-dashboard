// A Svelte action for a rendered Markdown container (#3405). The server can
// refuse or fail an embedded image (a private repository the token can't read,
// a file that isn't an image, a forge that is down). The browser would then
// draw a broken-image icon; this swaps in a link to the original address (#5240).
// `error` doesn't bubble, so the listener sits on the capture phase.
export function imageFallback(node: HTMLElement): { destroy(): void } {
  const onError = (event: Event) => {
    const img = event.target;
    if (
      !(img instanceof HTMLImageElement) ||
      !img.classList.contains('md-image')
    ) {
      return;
    }
    const text = img.alt
      ? `Image not available: ${img.alt}`
      : 'Image not available';
    // The page asks the server for every image and learns of a refusal only
    // here (#5240), so give the original address back as a link. Markdown
    // leaves the address off an image already inside a user's link.
    const original = img.dataset.original;
    let note: HTMLElement;
    if (original) {
      note = document.createElement('a');
      note.setAttribute('href', original);
      note.setAttribute('target', '_blank');
      note.setAttribute('rel', 'noopener noreferrer');
    } else {
      note = document.createElement('span');
    }
    note.className = 'md-image-missing';
    note.textContent = text;
    const link = img.parentElement;
    // Drop the link around it too: it points at the same image.
    (link instanceof HTMLAnchorElement && link.childNodes.length === 1
      ? link
      : img
    ).replaceWith(note);
  };
  // A loaded image drops its skeleton (#3468). `load` doesn't bubble either.
  const onLoad = (event: Event) => {
    if (
      event.target instanceof HTMLImageElement &&
      event.target.classList.contains('md-image')
    ) {
      event.target.classList.add('md-image-loaded');
      syncExpandControl(event.target);
    }
  };
  // An image that finished before this listener attached (a cached one) never
  // fires `load` for it, and markup can arrive later, so check what is already
  // there now and whenever nodes are added.
  const settle = () => {
    for (const img of node.querySelectorAll<HTMLImageElement>('img.md-image')) {
      if (img.complete && img.naturalWidth > 0) {
        img.classList.add('md-image-loaded');
        syncExpandControl(img);
      }
    }
  };
  const observer = new MutationObserver(settle);
  observer.observe(node, { childList: true, subtree: true });
  // A turned phone or a resized window changes which images the cap bites.
  const resizer =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(settle);
  resizer?.observe(node);
  node.addEventListener('error', onError, true);
  node.addEventListener('load', onLoad, true);
  settle();
  return {
    destroy: () => {
      observer.disconnect();
      resizer?.disconnect();
      node.removeEventListener('error', onError, true);
      node.removeEventListener('load', onLoad, true);
    },
  };
}

// A capped image (#3468) opens full size in the viewer, but the `zoom-in`
// cursor is the only hint and a touch screen has no cursor (#3835). Draw a
// visible "View larger" button after the image's link, only when the height
// cap really shrank it. The visible text leads the accessible name (WCAG
// 2.5.3); the alt text follows it, hidden, so several buttons tell apart.
export const EXPAND_CLASS = 'md-expand';

function isCapped(img: HTMLImageElement): boolean {
  // The cap is `min(480px, 70vh)`, which a computed style keeps as a math
  // function, so give it to a probe as its height and measure that.
  const probe = document.createElement('div');
  probe.style.cssText = `position:absolute;visibility:hidden;height:${getComputedStyle(img).maxHeight}`;
  document.body.append(probe); // outside the observed container
  const cap = probe.getBoundingClientRect().height;
  probe.remove();
  // Capped means the image sits at the cap (within rounding) and would have
  // been taller. Scaled down by width alone, it sits below the cap.
  return (
    cap > 0 &&
    img.getBoundingClientRect().height >= cap - 2 &&
    img.naturalHeight > cap + 2
  );
}

function syncExpandControl(img: HTMLImageElement): void {
  const link = img.parentElement;
  if (link?.tagName !== 'A' || link.childNodes.length !== 1) return;
  const next = link.nextElementSibling;
  const existing = next?.classList.contains(EXPAND_CLASS) ? next : null;
  const capped = isCapped(img);
  if (!capped) {
    existing?.remove();
    return;
  }
  if (existing) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = EXPAND_CLASS;
  button.append('View larger');
  if (img.alt) {
    const alt = document.createElement('span');
    alt.className = 'md-expand-alt';
    alt.textContent = ` ${img.alt}`;
    button.append(alt);
  }
  link.after(button);
}
