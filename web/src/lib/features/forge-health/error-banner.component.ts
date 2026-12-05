import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import ErrorBanner from './ErrorBanner.svelte';
import type { BannerError } from './error-banner.js';

// The banner that says a read or a write failed, as the page redraws it: it
// hands over a new object each time it has something to say. The states a
// reader sees are stories.

const mounted: ReturnType<typeof mount>[] = [];

function draw(first: BannerError | null) {
  const held = new SvelteMap<string, BannerError | null>([['error', first]]);
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(
    mount(ErrorBanner, {
      target: el,
      props: {
        get error() {
          return held.get('error') ?? null;
        },
      },
    }),
  );
  flushSync();
  return {
    el,
    banner: () => el.querySelector<HTMLElement>('#error-banner'),
    retry: () =>
      el.querySelector<HTMLButtonElement>('button.error-banner-retry'),
    show(error: BannerError | null) {
      held.set('error', error);
      flushSync();
    },
  };
}

afterEach(() => {
  for (const component of mounted.splice(0)) unmount(component);
  document.body.replaceChildren();
});

test('draws nothing without an error', () => {
  expect(draw(null).banner()).toBeNull();
});

test('says the message as an alert, with no Retry when there is nothing to retry', () => {
  const page = draw({ message: 'Could not refresh: boom' });
  const banner = page.banner();
  expect(banner?.getAttribute('role')).toBe('alert');
  expect(banner?.classList.contains('error-banner')).toBe(true);
  expect(banner?.querySelector('.error-banner-text')?.textContent).toBe(
    'Could not refresh: boom',
  );
  expect(page.retry()).toBeNull();
});

test('Retry calls what the page gave', () => {
  let retries = 0;
  const page = draw({
    message: 'The backend answered with an error (500)',
    onretry: () => retries++,
  });
  expect(page.retry()?.textContent).toBe('Retry');
  expect(page.retry()?.getAttribute('type')).toBe('button');
  page.retry()?.click();
  expect(retries).toBe(1);
});

test('a new error replaces the old one, even with the same words', () => {
  const page = draw({ message: 'Could not refresh: boom' });
  const first = page.banner();
  page.show({ message: 'Could not refresh: boom' });
  expect(page.banner()).not.toBe(first);
  expect(page.el.querySelectorAll('#error-banner')).toHaveLength(1);
});

test('clearing the error removes the banner', () => {
  const page = draw({ message: 'Could not refresh: boom' });
  page.show(null);
  expect(page.banner()).toBeNull();
});

test('a calm message is a status, not an alert, in the neutral style', () => {
  const page = draw({ message: 'Updating. Back in a moment.', calm: true });
  const banner = page.banner();
  expect(banner?.getAttribute('role')).toBe('status');
  expect(banner?.classList.contains('calm')).toBe(true);
  expect(banner?.textContent).toContain('Updating. Back in a moment.');
  expect(page.retry()).toBeNull();
});
