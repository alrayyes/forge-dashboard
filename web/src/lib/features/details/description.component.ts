import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import DetailsDescription from './DetailsDescription.svelte';
import { reactiveProps } from './header-props.svelte.js';

// The description section's contract: its heading, the rendered text or the
// note that there is none, the cut note, and the reactions. The dialog that
// holds it is covered by its stories and journeys.

const mounted: ReturnType<typeof mount>[] = [];

type Props = Parameters<typeof DetailsDescription>[1];

const none = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

function draw(over: Partial<Props> = {}) {
  const el = document.body.appendChild(document.createElement('div'));
  const props = reactiveProps({
    heading: 'Description',
    emptyNote: 'No description.',
    scope: 'description',
    body: {
      text: 'Fixes it.',
      truncated: false,
      edited: false,
      reactions: none,
    },
    html: '<p>Fixes it.</p>',
    collapsed: false,
    forgeLabel: 'GitHub',
    shown: null,
    ...over,
  } as Props);
  mounted.push(mount(DetailsDescription, { target: el, props }));
  flushSync();
  return el;
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('draws the heading and the rendered text', () => {
  const el = draw();

  expect(el.querySelector('h3')?.textContent).toBe('Description');
  expect(el.querySelector('.markdown')?.innerHTML).toBe('<p>Fixes it.</p>');
});

test('says so when the text is blank', () => {
  const el = draw({
    body: { text: '  ', truncated: false, edited: false, reactions: none },
  });

  expect(el.querySelector('.details-note')?.textContent).toBe(
    'No description.',
  );
  expect(el.querySelector('.markdown')).toBeNull();
});

test('puts a generated description behind a summary', () => {
  const el = draw({ collapsed: true });

  const folded = el.querySelector('details.details-collapsed');
  expect(folded?.querySelector('summary')?.textContent?.trim()).toBe(
    'Generated description',
  );
  expect(folded?.querySelector('.markdown')).not.toBeNull();
  // The summary is the heading, so the title is not drawn twice.
  expect(el.querySelector('h3')).toBeNull();
});

test('draws the summary as a section row with a chevron, like Related', () => {
  const el = draw({ collapsed: true });

  const summary = el.querySelector('details.details-collapsed > summary');
  // The chevron is decoration; the label is the summary's whole name.
  expect(
    summary?.querySelector('.details-chevron')?.getAttribute('aria-hidden'),
  ).toBe('true');
  expect(summary?.querySelector('.details-summary-label')?.textContent).toBe(
    'Generated description',
  );
  expect(summary?.textContent?.trim()).toBe('Generated description');
});

test('keeps the heading and the note when a bot left no description', () => {
  const el = draw({
    collapsed: true,
    body: { text: '', truncated: false, edited: false, reactions: none },
    html: '',
  });

  expect(el.querySelector('h3')?.textContent).toBe('Description');
  expect(el.querySelector('details')).toBeNull();
});

test('says where the rest is when the text was cut', () => {
  const el = draw({
    body: { text: 'Long', truncated: true, edited: false, reactions: none },
  });

  expect(el.querySelector('.details-note')?.textContent?.trim()).toBe(
    'Cut at 20,000 characters. The rest is on GitHub.',
  );
});

test('draws the reactions of the text', () => {
  const el = draw({
    body: {
      text: 'Fixes it.',
      truncated: false,
      edited: false,
      reactions: { ...none, thumbsUp: { count: 1, logins: ['alice'] } },
    },
  });

  expect(el.querySelector('.reaction')?.getAttribute('aria-label')).toBe(
    '1 thumbs up, from alice',
  );
});

test('leaves out a heading of its own that says what the section says', () => {
  const el = draw({
    html: '<h6 class="md-h2">Description:</h6>\n<p>Fixes it.</p>',
  });

  expect(el.querySelector('.markdown')?.textContent?.trim()).toBe('Fixes it.');
});

test('keeps any other first heading, and a later one of the same name', () => {
  const html =
    '<h6 class="md-h2">Why</h6>\n<h6 class="md-h2">Description</h6>\n';
  const el = draw({ html });

  expect(el.querySelector('.markdown')?.innerHTML).toBe(html);
});

test('says there is nothing when the heading was all of it', () => {
  const el = draw({ html: '<h6 class="md-h2">Description</h6>\n' });

  expect(el.querySelector('.details-note')?.textContent).toBe(
    'No description.',
  );
});
