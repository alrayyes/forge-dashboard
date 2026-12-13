import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { cdp } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import CommitHash from './CommitHash.svelte';

// A main branch row's head commit: the short hash links to the commit, and the
// button beside it copies the whole id (#6141).

const full = 'd98f3c2a41b0e7c6f5d4a3b2c1d0e9f8a7b6c5d4';
const props = {
  short: 'd98f3c2',
  full,
  url: `https://example.test/o/r/commit/${full}`,
};

function clipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
}

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'clipboard');
});

const button = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('button')!;
const status = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('[role="status"]')!;

test('the short hash links to the commit in a new tab', async () => {
  const screen = await render(CommitHash, props);
  const link = screen.container.querySelector('a')!;
  expect(link.textContent?.trim()).toBe('d98f3c2');
  expect(link.getAttribute('href')).toBe(props.url);
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  expect(link.getAttribute('aria-label')).toBe(
    'Commit d98f3c2 (opens in a new tab)',
  );
});

test('the button copies the whole hash and says so only once written', async () => {
  let resolve = () => {};
  const writeText = vi.fn(
    () =>
      new Promise<void>((r) => {
        resolve = r;
      }),
  );
  clipboard(writeText);
  const screen = await render(CommitHash, props);
  const copy = button(screen.container);
  expect(copy.getAttribute('aria-label')).toBe('Copy full commit hash d98f3c2');
  // The region exists, empty, before anything is said in it.
  expect(status(screen.container).textContent?.trim()).toBe('');

  copy.click();
  expect(writeText).toHaveBeenCalledWith(full);
  await Promise.resolve();
  expect(status(screen.container).textContent?.trim()).toBe('');
  resolve();
  await expect.poll(() => status(screen.container).textContent).toBe('Copied');
});

test('a refused write is said, not reported as a success', async () => {
  clipboard(() => Promise.reject(new Error('denied')));
  const screen = await render(CommitHash, props);
  button(screen.container).click();
  await expect
    .poll(() => status(screen.container).textContent)
    .toBe("Couldn't copy");
});

test('a page with no clipboard says it could not copy', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: undefined,
  });
  const screen = await render(CommitHash, props);
  button(screen.container).click();
  await expect
    .poll(() => status(screen.container).textContent)
    .toBe("Couldn't copy");
});

test('the outcome is cleared after a while', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  clipboard(() => Promise.resolve());
  const screen = await render(CommitHash, props);
  button(screen.container).click();
  await vi.advanceTimersByTimeAsync(0);
  expect(status(screen.container).textContent).toBe('Copied');
  await vi.advanceTimersByTimeAsync(5000);
  expect(status(screen.container).textContent).toBe('');
});

test('a new commit empties the outcome and keeps the button focused', async () => {
  clipboard(() => Promise.resolve());
  const screen = await render(CommitHash, props);
  const copy = button(screen.container);
  copy.focus();
  copy.click();
  await expect.poll(() => status(screen.container).textContent).toBe('Copied');

  await screen.rerender({ short: '0a1b2c3', full: `0a1b2c3${full.slice(7)}` });

  expect(status(screen.container).textContent).toBe('');
  expect(button(screen.container)).toBe(copy);
  expect(document.activeElement).toBe(copy);
});

test('a write that finishes after a new commit says nothing', async () => {
  let resolve = () => {};
  clipboard(
    () =>
      new Promise<void>((r) => {
        resolve = r;
      }),
  );
  const screen = await render(CommitHash, props);
  button(screen.container).click();
  await screen.rerender({ short: '0a1b2c3', full: `0a1b2c3${full.slice(7)}` });
  resolve();
  await new Promise((r) => setTimeout(r, 50));

  expect(status(screen.container).textContent).toBe('');
});

test('with no address or whole hash there is only the short hash', async () => {
  const screen = await render(CommitHash, { short: 'd98f3c2' });
  expect(screen.container.querySelector('a, button')).toBeNull();
  expect(screen.container.textContent?.trim()).toBe('d98f3c2');
});

test('an address that is not http is not linked', async () => {
  const screen = await render(CommitHash, {
    ...props,
    url: 'javascript:alert(1)',
  });
  expect(screen.container.querySelector('a')).toBeNull();
});

test('the button keeps an edge and its icon under forced colours', async () => {
  const screen = await render(CommitHash, props);
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  try {
    const copy = button(screen.container);
    const look = getComputedStyle(copy);
    expect(look.borderTopStyle).toBe('solid');
    expect(look.borderTopColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(copy.querySelector('svg')!).stroke).toBe(
      look.color,
    );
  } finally {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'none' }],
    });
  }
});

test('axe is clean', async () => {
  const screen = await render(CommitHash, props);
  const result = await axe.run(screen.container);
  expect(
    result.violations.map((v) => v.id).filter((id) => id !== 'region'),
  ).toEqual([]);
});
