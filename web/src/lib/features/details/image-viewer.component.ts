import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import ImageViewer from './ImageViewer.svelte';
import { imageOpener } from './image-viewer.js';

// The image viewer's contract: shown a link to an embedded image it opens a
// modal with the image, wraps Tab, and gives focus back to what opened it. The
// dialog that holds the page's descriptions is covered by its stories and
// journeys.

const mounted: ReturnType<typeof mount>[] = [];
const pixel = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

function draw() {
  const el = document.body.appendChild(document.createElement('div'));
  const viewer = mount(ImageViewer, { target: el });
  mounted.push(viewer);
  flushSync();
  const link = document.body.appendChild(document.createElement('a'));
  link.setAttribute('href', '#shot');
  link.innerHTML = `<img class="md-image" alt="A screenshot" src="${pixel}">`;
  return { el, viewer, link, dialog: el.querySelector('dialog') };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('draws a closed dialog with nothing in it', () => {
  const { dialog } = draw();

  expect(dialog?.open).toBe(false);
  expect(dialog?.childElementCount).toBe(0);
});

test('show puts focus on Close once the image is drawn', async () => {
  const { viewer, link, dialog } = draw();

  await viewer.show(link);

  expect(document.activeElement).toBe(
    dialog?.querySelector('button.lightbox-close'),
  );
});

test('show opens a modal with the title, the original, Close and the image', () => {
  const { viewer, link, dialog } = draw();

  viewer.show(link);
  flushSync();

  expect(dialog?.open).toBe(true);
  expect(dialog?.getAttribute('aria-label')).toBe('A screenshot');
  expect(dialog?.querySelector('h2')?.textContent).toBe('A screenshot');
  const original = dialog?.querySelector<HTMLAnchorElement>(
    'a.lightbox-original',
  );
  expect(original?.getAttribute('href')).toBe('#shot');
  expect(original?.target).toBe('_blank');
  expect(dialog?.querySelector('img')?.getAttribute('alt')).toBe(
    'A screenshot',
  );
});

test('Close shuts it, empties it and gives focus back to what opened it', async () => {
  const { viewer, link, dialog } = draw();
  const from = document.body.appendChild(document.createElement('button'));
  viewer.show(link, from);
  flushSync();

  dialog?.querySelector<HTMLButtonElement>('button.lightbox-close')?.click();

  await vi.waitFor(() => expect(dialog?.childElementCount).toBe(0));
  expect(dialog?.open).toBe(false);
  expect(document.activeElement).toBe(from);
});

test('a click on the backdrop shuts it and gives focus back to what opened it', async () => {
  const { viewer, link, dialog } = draw();
  const from = document.body.appendChild(document.createElement('button'));
  viewer.show(link, from);
  flushSync();

  // A click that lands on the <dialog> itself is a click outside its content.
  dialog?.click();

  await vi.waitFor(() => expect(dialog?.childElementCount).toBe(0));
  expect(dialog?.open).toBe(false);
  expect(document.activeElement).toBe(from);
});

test('a click inside it leaves it open', () => {
  const { viewer, link, dialog } = draw();
  viewer.show(link);
  flushSync();

  dialog?.querySelector<HTMLElement>('.lightbox-stage')?.click();

  expect(dialog?.open).toBe(true);
});

test('the dialog closing it from outside shuts it too', async () => {
  const { viewer, link, dialog } = draw();
  viewer.show(link);
  flushSync();

  viewer.close();
  await new Promise((resolve) => setTimeout(resolve));

  expect(dialog?.open).toBe(false);
});

test('Tab off the last control wraps to the first, Shift+Tab the other way', () => {
  const { viewer, link, dialog } = draw();
  viewer.show(link);
  flushSync();
  const [first, last] = [
    dialog?.querySelector<HTMLElement>('a.lightbox-original'),
    dialog?.querySelector<HTMLElement>('button.lightbox-close'),
  ];

  last?.focus();
  dialog?.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    }),
  );
  expect(document.activeElement).toBe(first);

  dialog?.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  expect(document.activeElement).toBe(last);
});

test('imageOpener answers the link of an image on a plain click only', () => {
  const { link } = draw();
  const img = link.firstElementChild as HTMLElement;
  const answer = (init: MouseEventInit = {}) => {
    let found: HTMLAnchorElement | null | undefined;
    document.addEventListener(
      'click',
      (event) => {
        found = imageOpener(event);
        // A real click on the link would leave the page.
        event.preventDefault();
      },
      { once: true },
    );
    img.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
    return found;
  };

  expect(answer()).toBe(link);
  expect(answer({ ctrlKey: true })).toBeNull();
  expect(answer({ metaKey: true })).toBeNull();
  expect(answer({ shiftKey: true })).toBeNull();
  expect(answer({ altKey: true })).toBeNull();
  expect(answer({ button: 1 })).toBeNull();

  link.append(' text');
  expect(answer()).toBeNull();
});
