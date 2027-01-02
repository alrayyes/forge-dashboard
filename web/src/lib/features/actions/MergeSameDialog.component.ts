import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { CONFIRM_GUARD_MS } from '#lib/data/confirm-arm.js';
import MergeSameDialog from './MergeSameDialog.svelte';
import type { MergeOutcome } from './merge-run';
import type { MergeSameRow } from './merge-same-run';

// The confirm and the run behind a same-title group's Merge (#6208).

const mounted: ReturnType<typeof mount>[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

const row = (
  number: number,
  blocker: string | null = null,
  head = `head${number}`,
): MergeSameRow => ({
  key: `github:acme/r${number}#${number}`,
  repo: `acme/r${number}`,
  number,
  head,
  blocker,
});

function open(
  rows: MergeSameRow[],
  answers: MergeOutcome[] = [],
  onclosed: () => void = () => {},
  held: Promise<void> = Promise.resolve(),
) {
  const el = document.body.appendChild(document.createElement('div'));
  const watch = document.body.appendChild(document.createElement('div'));
  const dialog = mount(MergeSameDialog, { target: el });
  mounted.push(dialog);
  flushSync();
  const sent: [string, string][] = [];
  let shown = rows;
  const request = {
    title: 'chore(deps): update vite to v8.1.0',
    read: () => shown,
    merge: (key: string, head: string) => {
      sent.push([key, head]);
      return held.then(
        (): MergeOutcome => answers[sent.length - 1] ?? { kind: 'merged' },
      );
    },
    watch,
    onclosed,
  };
  const again = () => dialog.open(request);
  again();
  flushSync();
  const change = async (next: MergeSameRow[]) => {
    shown = next;
    watch.append(document.createElement('i'));
    await vi.waitFor(() => flushSync());
  };
  return { el, sent, change, again };
}

const text = (el: Element | null | undefined) =>
  el?.textContent?.replace(/\s+/g, ' ').trim();
const button = (el: HTMLElement, name: string) =>
  [...el.querySelectorAll('button')].find((b) => text(b) === name);
// A single press, as a pointer makes it: one straight after opening counts.
const press = (el: HTMLElement, name: string, detail = 1) =>
  button(el, name)?.dispatchEvent(
    new MouseEvent('click', { bubbles: true, detail }),
  );
const lines = (el: HTMLElement) => [...el.querySelectorAll('li')].map(text);
const boxes = (el: HTMLElement) => [
  ...el.querySelectorAll<HTMLInputElement>('input[type=checkbox]'),
];

test('confirms with every member listed, the unmergeable off, Cancel focused', () => {
  const { el, sent } = open([row(1), row(2), row(3, 'checks running')]);

  expect(text(el.querySelector('h2'))).toBe('Merge 2 pull requests?');
  expect(text(el.querySelector('.merge-same-intro'))).toBe(
    'Same update in 2 repositories: chore(deps): update vite to v8.1.0. They merge one at a time, each at the commit you see now. Nothing merges until you press Merge 2.',
  );
  expect(lines(el)).toEqual([
    'acme/r1 #1 · green, mergeable',
    'acme/r2 #2 · green, mergeable',
    'acme/r3 #3 · checks running Not included',
  ]);
  expect(boxes(el).map((b) => [b.checked, b.disabled])).toEqual([
    [true, false],
    [true, false],
    [false, true],
  ]);
  expect(document.activeElement).toBe(button(el, 'Cancel'));
  expect(sent).toEqual([]);
});

test('unticking changes the count, and merges only what is ticked', async () => {
  const { el, sent } = open([row(1), row(2)]);

  boxes(el)[0]?.click();
  flushSync();
  press(el, 'Merge 1');

  await vi.waitFor(() => expect(sent).toEqual([[row(2).key, 'head2']]));
});

test('leaves out a member that moved or turned red while open, and says so', async () => {
  const { el, change } = open([row(1), row(2), row(3)]);

  await change([row(1), row(2, 'checks failed'), row(3, null, 'newer')]);

  expect(lines(el)).toEqual(['acme/r1 #1 · green, mergeable']);
  expect(text(el.querySelector('[role=status]'))).toBe(
    'Left out: acme/r2 #2, checks failed. acme/r3 #3, the branch changed.',
  );
  expect(button(el, 'Merge 1')).toBeTruthy();
});

test('runs one at a time and reports each row', async () => {
  const { el, sent } = open(
    [row(1), row(2)],
    [{ kind: 'merged' }, { kind: 'refused', code: 'head_moved' }],
  );

  press(el, 'Merge 2');

  await vi.waitFor(() =>
    expect(text(el.querySelector('.merge-same-summary'))).toBe(
      '1 merged, 1 refused',
    ),
  );
  expect(sent).toHaveLength(2);
  expect(text(el.querySelector('h2'))).toBe('Merging 2 pull requests');
  expect(lines(el)).toEqual([
    'acme/r1 #1 Merged',
    'acme/r2 #2 Refused: the head changed',
  ]);
  expect(document.activeElement).toBe(button(el, 'Close'));
});

test('says a member went into the merge queue, not that it merged', async () => {
  const { el } = open([row(1)], [{ kind: 'queued' }]);

  press(el, 'Merge 1');

  await vi.waitFor(() =>
    expect(text(el.querySelector('.merge-same-summary'))).toBe(
      '0 merged, 1 queued',
    ),
  );
  expect(lines(el)).toEqual(['acme/r1 #1 Added to the merge queue']);
});

test('stops at a rate limit and says when to try again', async () => {
  const resetsAt = new Date(Date.now() + 12 * 60_000).toISOString();
  const { el, sent } = open(
    [row(1), row(2), row(3)],
    [{ kind: 'merged' }, { kind: 'refused', code: 'rate_limited', resetsAt }],
  );

  press(el, 'Merge 3');

  await vi.waitFor(() =>
    expect(text(el.querySelector('.merge-same-intro'))).toBe(
      'Stopped: the forge is rate limiting. Nothing further was attempted. Try again in about 12 minutes.',
    ),
  );
  expect(sent).toHaveLength(2);
  expect(lines(el)[2]).toBe('acme/r3 #3 Not attempted');
});

// The close event can run while a button inside the closed dialog still has
// focus, so that is as lost as the body.
test('says it closed when focus is still on one of its own buttons', () => {
  const onclosed = vi.fn();
  const { el } = open([row(1), row(2)], [], onclosed);

  el.querySelector('dialog')?.dispatchEvent(new Event('close'));

  expect(onclosed).toHaveBeenCalledOnce();
});

test('Cancel merges nothing', () => {
  const { el, sent } = open([row(1), row(2)]);

  button(el, 'Cancel')?.click();

  expect(el.querySelector('dialog')?.open).toBe(false);
  expect(sent).toEqual([]);
});

test('has no accessibility violations, confirming and running', async () => {
  const { el } = open([row(1), row(2, 'checks failed')]);
  const violations = async () =>
    (
      await axe.run(el, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      })
    ).violations;

  expect(await violations()).toEqual([]);
  press(el, 'Merge 1');
  await vi.waitFor(() => expect(button(el, 'Done')?.disabled).toBe(false));
  expect(await violations()).toEqual([]);
});

// The second tap of a double tap lands where Merge now is.
test('a double tap on the opener does not confirm', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { el, sent } = open([row(1), row(2)]);

  press(el, 'Merge 2', 2);
  press(el, 'Merge 2', 0);
  flushSync();
  expect(sent).toEqual([]);

  vi.advanceTimersByTime(CONFIRM_GUARD_MS);
  press(el, 'Merge 2', 0);
  vi.useRealTimers();
  await vi.waitFor(() => expect(sent).toHaveLength(2));
});

test('says why another group did not open while a run is on', async () => {
  let finish = () => {};
  const { el, again } = open(
    [row(1), row(2)],
    [],
    () => {},
    new Promise<void>((done) => {
      finish = done;
    }),
  );
  press(el, 'Merge 2');
  flushSync();
  const note = () => text(el.querySelector('.merge-same-busy'));
  expect(note()).toBe('');

  el.querySelector('dialog')?.close();
  again();
  flushSync();

  expect(note()).toBe(
    'This run is still going. Open another group once it is done.',
  );
  finish();
  await vi.waitFor(() => expect(note()).toBe(''));
});
