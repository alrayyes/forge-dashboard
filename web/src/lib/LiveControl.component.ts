import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LiveControl from './LiveControl.svelte';

// A hidden tab can't be arranged from a story: it takes a stand-in clock and a
// stand-in for document.hidden (#6135).
let hidden = false;

function setHidden(next: boolean) {
  hidden = next;
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  hidden = false;
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'hidden');
});

test('a tab back from a long spell hidden gets the full wait again', async () => {
  const screen = await render(LiveControl, {
    paused: false,
    updatedAt: null,
    onpause: () => {},
    freshness: { heardAt: Date.now(), downSince: null },
  });
  const word = () =>
    screen.container.querySelector('.live-status')?.textContent?.trim();

  setHidden(true);
  await vi.advanceTimersByTimeAsync(300_000);
  setHidden(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(word()).toBe('Live');
  expect(screen.container.querySelector('[role=status]')?.textContent).toBe('');

  // Still nothing heard once the wait is over in view.
  await vi.advanceTimersByTimeAsync(61_000);
  expect(word()).toBe('Not updating');
});

test('rows drawn from the last snapshot say so, and may be out of date', async () => {
  const screen = await render(LiveControl, {
    paused: false,
    updatedAt: new Date(Date.now() - 90_000).toISOString(),
    onpause: () => {},
    kept: true,
  });
  const note = screen.container.querySelector('[data-testid=live-kept]');
  expect(note?.textContent).toContain('last snapshot');
  expect(note?.textContent).toContain('may be out of date');
  // Specs and stories find the time by this class: the note must not match.
  expect(screen.container.querySelectorAll('.live-updated')).toHaveLength(1);
  expect(note?.classList.contains('live-updated')).toBe(false);

  await screen.rerender({ kept: false });
  expect(screen.container.querySelector('[data-testid=live-kept]')).toBeNull();
});

test('a low budget shows an amber chip that goes at its reset time (#6350)', async () => {
  const screen = await render(LiveControl, {
    paused: false,
    updatedAt: null,
    onpause: () => {},
    freshness: { heardAt: Date.now(), downSince: null },
    forges: [
      {
        forge: 'github',
        reachable: true,
        rateLimits: [
          {
            name: 'rest',
            limit: 5000,
            remaining: 100,
            resetsAt: new Date(Date.now() + 30_000).toISOString(),
          },
        ],
      },
    ],
  });
  const chip = () =>
    screen.container.querySelector('[data-testid=live-low]')?.textContent;

  expect(chip()).toContain('budget low');

  await vi.advanceTimersByTimeAsync(31_000);
  expect(chip()).toBeUndefined();
});

test('a spent budget past its reset reads Live again without a new snapshot', async () => {
  const screen = await render(LiveControl, {
    paused: false,
    updatedAt: null,
    onpause: () => {},
    freshness: { heardAt: Date.now(), downSince: null },
    forges: [
      {
        forge: 'github',
        reachable: true,
        rateLimits: [
          {
            name: 'rest',
            limit: 5000,
            remaining: 0,
            resetsAt: new Date(Date.now() + 30_000).toISOString(),
          },
        ],
      },
    ],
  });
  const word = () =>
    screen.container.querySelector('.live-status')?.textContent?.trim();

  expect(word()).toContain('budget spent');

  await vi.advanceTimersByTimeAsync(31_000);
  expect(word()).toBe('Live');
});
