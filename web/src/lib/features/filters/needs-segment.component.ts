import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../data/forges.js';
import NeedsSegment from './NeedsSegment.svelte';
import { setNeedsKnowledge } from './needs.js';
import { offerNeeds } from './offers.js';

// The Show choice of Pull requests, Bot pull requests and Issues (#8877): the
// filter bar's copy, the count the page writes into it and when it is dimmed.

const mounted: ReturnType<typeof mount>[] = [];

function draw(props: { sheet?: boolean } = {}) {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(NeedsSegment, { target: el, props }));
  flushSync();
  const group = el.querySelector<HTMLElement>('.needs-group') as HTMLElement;
  return {
    group,
    buttons: [...group.querySelectorAll<HTMLButtonElement>('button')],
  };
}

afterEach(() => {
  setNeedsKnowledge(undefined);
  resetForgeCapabilities();
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

const rows = [1, 2].map((number) => ({
  forge: 'forgejo',
  repo: 'a/b',
  number,
}));
const marked = (row: { number?: number }) => row.number === 1;
const offer = (pool = rows, picked = '') => {
  const drawn = draw();
  offerNeeds([drawn.group], pool as never, picked);
  const [, you] = drawn.buttons;
  return {
    text: you.textContent?.replace(/\s+/g, ' ').trim(),
    dimmed: you.dataset.noMatch === 'true',
  };
};

test('is a pill group named Show, All pressed, with no count yet', () => {
  const { group, buttons } = draw();

  expect(group.getAttribute('role')).toBe('radiogroup');
  expect(group.querySelector('.filter-group-label')?.textContent?.trim()).toBe(
    'Show',
  );
  expect(buttons.map((b) => b.dataset.needs)).toEqual(['any', 'you']);
  expect(buttons.map((b) => b.textContent?.trim())).toEqual([
    'All',
    'Needs you',
  ]);
  expect(buttons.map((b) => b.getAttribute('aria-checked'))).toEqual([
    'true',
    'false',
  ]);
});

test('the copy for the phone sheet is marked sheet-only', () => {
  expect(draw({ sheet: true }).group.classList.contains('sheet-only')).toBe(
    true,
  );
});

test('counts the marked rows', () => {
  setNeedsKnowledge({ marked, unread: '' });

  expect(offer()).toEqual({ text: 'Needs you 1', dimmed: false });
});

test('is dimmed with 0 when no row needs you', () => {
  setNeedsKnowledge({ marked, unread: '' });

  expect(offer([rows[1]])).toEqual({ text: 'Needs you 0', dimmed: true });
});

test('is not offered when no connected forge can mark a row', () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { notificationMarks: false } },
  ]);
  const { group } = draw();
  offerNeeds([group], rows as never, '');

  expect(group.hidden).toBe(true);
});

test('neither counts nor dims before the notifications have loaded', () => {
  expect(offer()).toEqual({ text: 'Needs you', dimmed: false });
});

test('neither counts 0 nor dims when they could not be read', () => {
  setNeedsKnowledge({ marked, unread: 'Couldn’t check.' });

  expect(offer([rows[1]])).toEqual({ text: 'Needs you', dimmed: false });
  // What was read before still counts.
  expect(offer()).toEqual({ text: 'Needs you 1', dimmed: false });
});
