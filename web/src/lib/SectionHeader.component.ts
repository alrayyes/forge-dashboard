import axe from 'axe-core';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import './../../.storybook/app-styles.ts';
import { releasesState } from './releases-state.svelte';
import SectionHeader, { sectionHeading } from './SectionHeader.svelte';

// The one section header every overview page draws (#5896): the heading
// first, then what the page puts beside it, in that order for the eye and for
// Tab. The heading sits inside the panel, so the panel is the thing it names.

let part: ReturnType<typeof mount> | undefined;

const text = (html: string) => createRawSnippet(() => ({ render: () => html }));

function show() {
  const panel = document.createElement('section');
  panel.setAttribute('aria-label', 'Main branches');
  panel.className = 'board';
  document.body.append(panel);
  part = mount(SectionHeader, {
    target: panel,
    props: {
      heading: 'Main branches',
      controls: text('<button type="button">Refresh</button>'),
      after: text('<p id="note">A note under the header</p>'),
    },
  });
  flushSync();
  return panel;
}

afterEach(() => {
  if (part) void unmount(part);
  part = undefined;
  document.body.replaceChildren();
});

test('the heading comes first, then the controls, then the note', async () => {
  await page.viewport(1280, 800);
  const panel = show();

  const h1 = panel.querySelector('h1');
  const button = panel.querySelector('button');
  const note = panel.querySelector('#note');
  expect(h1?.textContent).toBe('Main branches');
  expect(h1?.compareDocumentPosition(button as Node)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  expect(button?.compareDocumentPosition(note as Node)).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
});

test('the controls sit beside the heading on a desktop and wrap on a phone', async () => {
  await page.viewport(1280, 800);
  const panel = show();
  const h1 = panel.querySelector('h1') as HTMLElement;
  const button = panel.querySelector('button') as HTMLElement;
  expect(button.getBoundingClientRect().top).toBeLessThan(
    h1.getBoundingClientRect().bottom,
  );
  await page.viewport(390, 800);
  expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
});

test('axe is clean at 1280px and 390px', async () => {
  for (const width of [1280, 390]) {
    await page.viewport(width, 800);
    const panel = show();
    expect((await axe.run(panel)).violations).toEqual([]);
    void unmount(part as ReturnType<typeof mount>);
    part = undefined;
    panel.remove();
  }
});

test('each page has its own heading', () => {
  expect(
    ['pulls', 'bots', 'issues', 'releases'].map((v) => sectionHeading(v)),
  ).toEqual(['Pull requests', 'Bots', 'Issues', 'Waiting to ship']);
  releasesState.tab = 'published';
  expect(sectionHeading('releases')).toBe('Published releases');
  releasesState.tab = 'waiting';
});
