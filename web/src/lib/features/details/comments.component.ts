import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import DetailsComments from './DetailsComments.svelte';
import { reactiveProps } from './header-props.svelte.js';

// The comments section's contract: the count, one item per comment with its
// author, time and text, the notes for a cut thread and for review comments on
// lines, and the one comment the comment pill landed on. The dialog that holds
// it is covered by its stories and journeys.

const mounted: ReturnType<typeof mount>[] = [];

type Props = Parameters<typeof DetailsComments>[1];

const none = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

function comment(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    author: { login: 'alice', avatarUrl: '', url: '' },
    createdAt: new Date().toISOString(),
    updatedAt: null,
    edited: false,
    truncated: false,
    text: 'Looks good.',
    reactions: none,
    ...over,
  };
}

function draw(over: Partial<Props> = {}) {
  const el = document.body.appendChild(document.createElement('div'));
  const props = reactiveProps({
    comments: [comment('c1')],
    commentCount: 1,
    commentsTruncated: false,
    html: { c1: '<p>Looks good.</p>' },
    forgeId: 'github',
    forgeLabel: 'GitHub',
    url: 'https://github.com/acme/widgets/pull/7',
    landedId: null,
    lineNote: null,
    brokenAvatars: {},
    shown: null,
    ...over,
  } as Props);
  mounted.push(mount(DetailsComments, { target: el, props }));
  flushSync();
  return { el, props };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('draws the count and a comment with its author, time and text', () => {
  const { el } = draw();

  expect(el.querySelector('h3')?.textContent).toBe('Comments (1)');
  expect(el.querySelector('.comment-login')?.textContent).toBe('alice');
  expect(el.querySelector('.comment-time')?.textContent?.trim()).toBe(
    'just now',
  );
  expect(el.querySelector('.markdown')?.innerHTML).toBe('<p>Looks good.</p>');
  expect(el.querySelector('.comment-edited')).toBeNull();
});

test('marks an edited comment and a deleted account', () => {
  const { el } = draw({
    comments: [comment('c1', { edited: true, author: null })],
  });

  expect(el.querySelector('.comment-edited')?.textContent?.trim()).toBe(
    'edited',
  );
  expect(el.querySelector('.comment-login')?.textContent).toBe('ghost');
  expect(el.querySelector('span.avatar')?.textContent?.trim()).toBe('?');
});

test('links the avatar and name to the person when the forge has a page', () => {
  const { el } = draw({
    comments: [
      comment('c1', {
        author: {
          login: 'alice',
          avatarUrl: '',
          url: 'https://github.com/alice',
        },
      }),
    ],
  });

  const link = el.querySelector<HTMLAnchorElement>('a.comment-person');
  expect(link?.getAttribute('href')).toBe('https://github.com/alice');
  expect(link?.rel).toBe('noopener noreferrer');
});

test('says so when there are no comments', () => {
  const { el } = draw({ comments: [], commentCount: 0 });

  expect(el.querySelector('.details-note')?.textContent).toBe('No comments.');
  expect(el.querySelector('ol')).toBeNull();
});

test('notes review comments on lines, and not the lack of comments', () => {
  const { el } = draw({
    comments: [],
    commentCount: 0,
    lineNote: { text: '3 review comments are not shown.', link: 'Read them' },
  });

  const notes = el.querySelectorAll('.details-note');
  expect(notes).toHaveLength(1);
  expect(notes[0]?.textContent).toContain('3 review comments are not shown.');
  expect(notes[0]?.querySelector('a')?.getAttribute('href')).toBe(
    'https://github.com/acme/widgets/pull/7',
  );
  expect(notes[0]?.querySelector('a')?.textContent).toContain(
    'Read them on GitHub',
  );
});

test('points to the rest when the thread was cut', () => {
  const { el } = draw({ commentsTruncated: true, commentCount: 40 });

  const note = el.querySelector('.details-note');
  expect(note?.textContent).toContain('Showing the first 1 of 40');
  expect(note?.querySelector('a')?.textContent).toContain(
    'Read the rest on GitHub',
  );
  expect(note?.classList.contains('details-cut-pinned')).toBe(false);
});

test('pins the cut note and makes the landed comment focusable after a jump', () => {
  const { el } = draw({ commentsTruncated: true, landedId: 'c1' });

  expect(
    el.querySelector('.details-note')?.classList.contains('details-cut-pinned'),
  ).toBe(true);
  expect(el.querySelector('.details-comment')?.getAttribute('tabindex')).toBe(
    '-1',
  );
});

test('notes a comment that was cut', () => {
  const { el } = draw({ comments: [comment('c1', { truncated: true })] });

  expect(el.querySelector('li .details-note')?.textContent).toBe(
    'Cut at 20,000 characters.',
  );
});

test('says the comments are loading, not that there are none, and drops the count', () => {
  const { el } = draw({ comments: [], commentCount: 0, read: 'loading' });

  expect(
    el.querySelector('[data-testid="details-comments-loading"]')?.textContent,
  ).toContain('Loading comments');
  expect(el.textContent).not.toContain('No comments.');
  expect(el.textContent).not.toContain('Comments (0)');
});

test('says the comments could not be read, never that there are none', () => {
  const { el } = draw({ comments: [], commentCount: 0, read: 'failed' });

  expect(
    el.querySelector('[data-testid="details-comments-failed"]')?.textContent,
  ).toContain('could not be read');
  expect(el.textContent).not.toContain('No comments.');
});
