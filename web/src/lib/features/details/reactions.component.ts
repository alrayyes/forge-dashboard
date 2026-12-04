import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import DetailsReactions from './DetailsReactions.svelte';
import { reactiveProps } from './header-props.svelte.js';

// The reaction pills' contract: a pill for each thumb with a count, named by
// its count and people, with the people listed while hovered or focused.

const mounted: ReturnType<typeof mount>[] = [];

type Props = Parameters<typeof DetailsReactions>[1];

function draw(over: Partial<Props> = {}) {
  const el = document.body.appendChild(document.createElement('div'));
  const props = reactiveProps({
    reactions: {
      thumbsUp: { count: 2, logins: ['alice', 'bob'] },
      thumbsDown: { count: 0, logins: [] },
    },
    scope: 'description',
    shown: null,
    ...over,
  } as Props);
  mounted.push(mount(DetailsReactions, { target: el, props }));
  flushSync();
  return { el, props };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('draws nothing when no one reacted', () => {
  const { el } = draw({
    reactions: {
      thumbsUp: { count: 0, logins: [] },
      thumbsDown: { count: 0, logins: [] },
    },
  });

  expect(el.querySelector('.reactions')).toBeNull();
});

test('draws a named pill for a thumb with a count and none for the other', () => {
  const { el } = draw();

  const pills = el.querySelectorAll('.reaction');
  expect(pills).toHaveLength(1);
  expect(pills[0]?.getAttribute('aria-label')).toBe(
    '2 thumbs up, from alice and bob',
  );
  expect(pills[0]?.textContent).toContain('👍');
});

test('hovering a pill lists its people and leaving hides them', () => {
  const { el, props } = draw();
  const pill = el.querySelector<HTMLElement>('.reaction');

  pill?.dispatchEvent(new MouseEvent('mouseenter'));
  flushSync();
  expect(props.shown).toBe('description:thumbs up');
  expect(el.querySelector('.reaction-people')?.textContent?.trim()).toBe(
    'thumbs up: alice and bob',
  );

  pill?.dispatchEvent(new MouseEvent('mouseleave'));
  flushSync();
  expect(props.shown).toBeNull();
  expect(el.querySelector('.reaction-people')).toBeNull();
});

test('leaving a pill leaves the list of another one up', () => {
  const { el, props } = draw({ shown: 'other:thumbs up' });

  el.querySelector('.reaction')?.dispatchEvent(new MouseEvent('mouseleave'));
  flushSync();

  expect(props.shown).toBe('other:thumbs up');
});
