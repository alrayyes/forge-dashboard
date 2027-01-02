import { afterEach, expect, test } from 'vitest';
import { imageSourceFor } from '../../ui/image-source';
import { renderMarkdown } from '../../ui/markdown';
import { imageFallback } from './image-fallback';

// Issue 5240.
// The page asks the server for every embedded image and no longer decides
// first which ones it will fetch. An image the server refuses or fails fires
// `error`, and the page then shows a link to the original in its place.

let host: HTMLElement | undefined;
let action: { destroy(): void } | undefined;

afterEach(() => {
  action?.destroy();
  host?.remove();
});

async function mount(text: string): Promise<HTMLElement> {
  host = document.createElement('div');
  host.innerHTML = await renderMarkdown(text, {
    imageSource: imageSourceFor('x'),
  });
  document.body.append(host);
  action = imageFallback(host);
  return host;
}

const refuse = (img: Element | null) => img?.dispatchEvent(new Event('error'));

test('a refused image becomes a link to the original, named by its alt text', async () => {
  const root = await mount('![a chart](https://example.org/chart.png)');
  refuse(root.querySelector('img.md-image'));

  expect(root.querySelector('img')).toBeNull();
  const link = root.querySelector<HTMLAnchorElement>('a');
  expect(link?.href).toBe('https://example.org/chart.png');
  expect(link?.target).toBe('_blank');
  expect(link?.rel).toBe('noopener noreferrer');
  expect(link?.textContent).toBe('Image not available: a chart');
  expect(root.querySelectorAll('a')).toHaveLength(1);
});

test('a refused image with no alt text is still a link', async () => {
  const root = await mount('![](https://example.org/chart.png)');
  refuse(root.querySelector('img.md-image'));

  const link = root.querySelector<HTMLAnchorElement>('a');
  expect(link?.href).toBe('https://example.org/chart.png');
  expect(link?.textContent).toBe('Image not available');
});

test('a refused image inside a link stays plain text, never a nested link', async () => {
  const root = await mount(
    '[![shot](https://example.org/a.png)](https://example.org/page) more',
  );
  refuse(root.querySelector('img.md-image'));

  expect(root.querySelector('img')).toBeNull();
  expect(root.querySelector('a a')).toBeNull();
  expect(root.textContent).toContain('Image not available: shot');
});
