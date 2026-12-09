import { expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import Dashboard from './Dashboard.svelte';

// A click now swaps one dashboard page for another without a reload, so what
// Dashboard.svelte puts on the window has to come off when it goes. The issues
// view listens for scroll; left behind, that listener would keep redrawing a
// list that is no longer on the page.

test('the issues view takes its scroll listener off the window when it unmounts', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  );
  const signals: AbortSignal[] = [];
  const add = window.addEventListener.bind(window);
  const spy = vi
    .spyOn(window, 'addEventListener')
    .mockImplementation((type, listener, options) => {
      if (type === 'scroll' && typeof options === 'object' && options?.signal)
        signals.push(options.signal);
      add(type, listener, options);
    });

  render(Dashboard, { view: 'issues' });
  await expect.poll(() => signals.length).toBeGreaterThan(0);
  expect(signals.every((s) => !s.aborted)).toBe(true);

  cleanup();
  expect(signals.every((s) => s.aborted)).toBe(true);

  spy.mockRestore();
  vi.unstubAllGlobals();
});
