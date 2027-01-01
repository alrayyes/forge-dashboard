import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import EmptyResults from '#lib/ui/EmptyResults.svelte';
import { type EmptyView, pillCause } from './empty-results.js';
import { reactiveProps } from './empty-results-props.svelte.js';

// The message over an emptied list: it names what is set, its buttons undo one
// filter each, focus moves only when a button is pressed, and a screen reader
// hears it once (#6126). What the words are is in empty-results.test.ts.

const mounted: ReturnType<typeof mount>[] = [];

function draw(props: { empty: boolean; view: EmptyView }) {
  const target = document.body.appendChild(document.createElement('div'));
  const state = reactiveProps(props);
  mounted.push(mount(EmptyResults, { target, props: state }));
  flushSync();
  return { target, state };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

const failing = (clear = () => {}, focus?: () => HTMLElement | null) => ({
  text: 'Nothing is failing.',
  resets: [pillCause('ci', 'failing', clear, focus)],
});

test('names the pick and offers its reset', () => {
  const { target } = draw({ empty: true, view: failing() });

  expect(target.querySelector('p')?.textContent).toBe('Nothing is failing.');
  expect(target.querySelector('button')?.textContent?.trim()).toBe(
    'Show all CI states',
  );
});

test('is hidden while a row matches', () => {
  const { target } = draw({ empty: false, view: failing() });

  expect(target.querySelector<HTMLElement>('.no-results')?.hidden).toBe(true);
});

test('the button clears its filter and focuses what the cause names', async () => {
  const all = document.body.appendChild(document.createElement('button'));
  const cleared: string[] = [];
  const { target } = draw({
    empty: true,
    view: failing(
      () => cleared.push('ci'),
      () => all,
    ),
  });

  target.querySelector('button')?.click();
  await new Promise((done) => setTimeout(done));

  expect(cleared).toEqual(['ci']);
  expect(document.activeElement).toBe(all);
});

test('says it through a status region, once, and never moves focus by itself', () => {
  const outside = document.body.appendChild(document.createElement('button'));
  outside.focus();
  const { target, state } = draw({ empty: false, view: failing() });
  const region = () => target.querySelector('[role="status"]');

  expect(region()?.textContent).toBe('');

  state.empty = true;
  flushSync();
  expect(region()?.textContent).toBe('Nothing is failing.');
  expect(document.activeElement).toBe(outside);

  state.empty = false;
  flushSync();
  expect(region()?.textContent).toBe('');
});

test('has no axe violations', async () => {
  const { target } = draw({ empty: true, view: failing() });

  const { violations } = await axe.run(target);

  expect(violations).toEqual([]);
});
