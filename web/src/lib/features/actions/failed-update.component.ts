import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page as viewport } from 'vitest/browser';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createFeedbackStore } from '#lib/feedback.js';
import { mountFeedbackUI } from '#lib/feedback-ui.js';
import { createFailedUpdate } from './failed-update.js';

const CONFLICT =
  'The forge refused to update the branch, usually because it conflicts with its base.';
const key = 'f:demo-owner/demo-repo#106';

function pull(
  failedAt: string | null,
  { reason = CONFLICT, enabled = true, kind = 'human' } = {},
) {
  return {
    forge: 'f',
    repo: 'demo-owner/demo-repo',
    number: 106,
    kind,
    autoUpdate: {
      enabled,
      source: 'page',
      unavailable: null,
      ...(failedAt && {
        failure: { code: 'conflict', reason, failedAt, retryAt: failedAt },
      }),
    },
  } as unknown as PullRequestItem;
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

function setUp(post: () => Promise<void> = () => Promise.resolve()) {
  let pulls = [pull('2026-12-25T10:00:00Z')];
  const list = document.body.appendChild(document.createElement('div'));
  list.id = 'pr-rows';
  const row = list.appendChild(document.createElement('div'));
  row.className = 'row';
  const announce = vi.fn();
  const posted = vi.fn(post);
  const failed = createFailedUpdate({
    pulls: () => pulls,
    post: posted,
    changed: () => ui.syncRows(),
    announce,
  });
  const ui = mountFeedbackUI(createFeedbackStore(), {
    countdownText: () => '',
    rowLines: failed.lines,
  });
  ui.decorateRow(row, key);
  return {
    ui,
    row,
    posted,
    announce,
    failed,
    read: (next: PullRequestItem) => {
      pulls = [next];
      ui.syncRows();
    },
    text: () => row.querySelector('.row-feedback-text')?.textContent,
    button: () => row.querySelector('button') as HTMLButtonElement,
  };
}

test('a failed automatic update is said on the row, with Retry alone', () => {
  const { row, text, button } = setUp();
  expect(text()).toBe(`The last automatic update failed. ${CONFLICT}`);
  expect([...row.querySelectorAll('button')]).toEqual([button()]);
  expect(button().textContent).toBe('Retry');
  expect(button().getAttribute('aria-label')).toBe(
    'Retry the automatic update of demo-owner/demo-repo#106',
  );
});

test.each([
  ['nothing failed', pull(null)],
  [
    'a bot rebase request, which records no failure',
    pull(null, { kind: 'dependency' }),
  ],
  [
    'automatic updates are off',
    pull('2026-12-25T10:00:00Z', { enabled: false }),
  ],
])('no line when %s', (_name, item) => {
  const { row, read } = setUp();
  read(item);
  expect(row.querySelector('.row-feedback')).toBeNull();
});

test('Retry asks once and waits for the next attempt to answer', async () => {
  const { posted, button, text, read, announce, row } = setUp();
  button().focus();
  button().click();
  expect(button().textContent).toBe('Retrying…');
  expect(button().getAttribute('aria-disabled')).toBe('true');
  // Focus stays on the button that was pressed, though the line is rebuilt.
  expect(document.activeElement).toBe(button());
  button().click();
  await vi.waitFor(() => expect(announce).toHaveBeenCalled());
  expect(posted).toHaveBeenCalledTimes(1);
  expect(announce).toHaveBeenCalledWith(
    'Trying the automatic update of demo-owner/demo-repo#106 again.',
  );
  // The board still carries the old failure until the server has tried.
  read(pull('2026-12-25T10:00:00Z'));
  expect(button().textContent).toBe('Retrying…');

  read(
    pull('2026-12-25T10:01:00Z', { reason: "The update didn't go through." }),
  );
  expect(text()).toBe(
    "The last automatic update failed. The update didn't go through.",
  );
  expect(button().textContent).toBe('Retry');
  expect(button().hasAttribute('aria-disabled')).toBe(false);
  expect(document.activeElement).toBe(button());

  read(pull(null));
  expect(row.querySelector('.row-feedback')).toBeNull();
  // The line took the button with it: focus stays on the row.
  expect(document.activeElement).toBe(row);
});

test('a refused Retry says why and can be pressed again', async () => {
  const { button, text, announce } = setUp(() =>
    Promise.reject(Object.assign(new Error('rate limited'), { status: 429 })),
  );
  button().click();
  await vi.waitFor(() => expect(button().textContent).toBe('Retry'));
  expect(text()).toBe(
    `The last automatic update failed. ${CONFLICT} Couldn't retry: rate limited`,
  );
  expect(announce).toHaveBeenCalledWith(
    "Couldn't retry the automatic update of demo-owner/demo-repo#106: rate limited",
  );
});

test('a Retry that gets no answer says the server was out of reach', async () => {
  const { button, text } = setUp(() =>
    Promise.reject(new TypeError('Failed to fetch')),
  );
  button().click();
  await vi.waitFor(() => expect(button().textContent).toBe('Retry'));
  expect(text()).toContain("Couldn't retry: Couldn't reach the server.");
});

test('a Retry nothing answers gives the button back after a minute', async () => {
  vi.useFakeTimers();
  const { button, ui } = setUp();
  button().click();
  await vi.advanceTimersByTimeAsync(59_000);
  ui.syncRows();
  expect(button().textContent).toBe('Retrying…');
  await vi.advanceTimersByTimeAsync(1000);
  ui.syncRows();
  expect(button().textContent).toBe('Retry');
});

const cases = [1280, 768, 390, 320].flatMap((width) =>
  ['light', 'dark'].map((scheme) => [width, scheme] as const),
);

test.each(cases)(
  'the line fits and passes axe at %ipx, %s',
  async (width, scheme) => {
    await viewport.viewport(width, 800);
    document.documentElement.setAttribute('data-theme', scheme);
    const { row, button } = setUp();
    const line = row.querySelector('.row-feedback-line') as HTMLElement;
    expect((await axe.run(line)).violations).toEqual([]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(button().getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(button().getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
  },
);
