import axe from 'axe-core';
import { flushSync } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { type ClosingIssue, closingFold } from '#lib/closing-issues.js';
import {
  type LinkedPullRequest,
  linkedFold,
  type PillCiRenderer,
} from '#lib/linked-pull-requests.js';
import { type MentionedIssue, mentionFold } from '#lib/mentioned-issues.js';
import { relatedBandData } from '#lib/related-band.js';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import RelatedBand from './RelatedBand.svelte';

// The band is drawn again while its dialog is open. Unlike a list row, which
// stays as drawn until the board redraws it, the band takes each new draw: the
// same pills are written where they stand, and any other set replaces them.

const REPO = 'demo-owner/demo-repo';

const pull = (
  number: number,
  over: Partial<LinkedPullRequest> = {},
): LinkedPullRequest => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci: 'none',
  checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  ...over,
});

const ticket = (
  number: number,
  over: Partial<ClosingIssue> = {},
): ClosingIssue => ({
  repo: REPO,
  number,
  url: `https://example.com/${REPO}/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
  state: 'unknown',
  ...over,
});

const badgeOf =
  (word: string): PillCiRenderer =>
  () => ({
    badge: { model: ciPillModel({ cls: 'none', glyph: '', word }) },
    label: word,
    said: word,
  });

type Draw = {
  renderCi?: PillCiRenderer;
  onFollow?: (pr: LinkedPullRequest) => void;
};

/** An issue's band with one Closed by row. */
const issueBand = (
  key: string,
  list: LinkedPullRequest[],
  { renderCi, onFollow }: Draw = {},
) =>
  relatedBandData(
    'issue',
    { closes: list },
    { closes: linkedFold(key, REPO, list, renderCi, onFollow) },
  ) as NonNullable<ReturnType<typeof relatedBandData>>;

// The section starts closed and remembers what was chosen (#5230). Every test
// below but the ones about that choice reads the pills, so they start open.
const OPEN_KEY = 'related-band-open';
beforeEach(() => localStorage.setItem(OPEN_KEY, 'true'));
afterEach(() => {
  localStorage.removeItem(OPEN_KEY);
  vi.restoreAllMocks();
});

const heading = () =>
  document.querySelector<HTMLButtonElement>('.related-head button');
const rowsShown = () =>
  [...document.querySelectorAll<HTMLElement>('.related-row')].every(
    (row) => !row.closest('[hidden]'),
  );

const pills = () => [...document.querySelectorAll<HTMLElement>('.linked-pr')];
const toggle = () =>
  document.querySelector<HTMLButtonElement>('.related-toggle');
const eight = (last: Partial<LinkedPullRequest> = {}) =>
  Array.from({ length: 8 }, (_, i) => pull(i + 1, i === 7 ? last : {}));

test('draws the band pills as links with the same nodes as before', async () => {
  await render(RelatedBand, {
    band: issueBand('shape', [
      pull(4, { repo: 'demo-owner/other', state: 'merged', kind: 'issue' }),
    ]),
  });

  const [pill] = pills();
  expect(pill.tagName).toBe('A');
  expect(pill.getAttribute('class')).toBe('linked-pr');
  expect(pill.getAttribute('href')).toBe(
    '/pull-requests.html?pr=github/demo-owner/demo-repo/4',
  );
  expect(pill.hasAttribute('target')).toBe(false);
  expect(pill.hasAttribute('id')).toBe(false);
  expect(pill.querySelector('.linked-pr-ref')?.textContent).toBe(
    'demo-owner/other#4',
  );
  expect(pill.parentElement?.getAttribute('class')).toBe('linked-prs');
  expect(pill.parentElement?.parentElement?.getAttribute('class')).toMatch(
    /^related-host/,
  );
  // No element here but the host takes a scoping class.
  expect(pill.parentElement?.getAttribute('class')).toBe('linked-prs');
});

test('a plain click follows in place and a modified one is left alone', async () => {
  const followed: number[] = [];
  await render(RelatedBand, {
    band: issueBand('follow', [pull(1)], {
      onFollow: (pr) => followed.push(pr.number),
    }),
  });
  const stopped: boolean[] = [];
  const watch = (event: Event) => {
    stopped.push(event.defaultPrevented);
    event.preventDefault();
  };
  window.addEventListener('click', watch);
  const click = (init: MouseEventInit) =>
    pills()[0].dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, ...init }),
    );
  click({});
  click({ ctrlKey: true });
  window.removeEventListener('click', watch);

  expect(followed).toEqual([1]);
  expect(stopped).toEqual([true, false]);
});

test('a new draw of the same pills writes them where they stand', async () => {
  const followed: string[] = [];
  const draw = (word: string, state: 'open' | 'merged') =>
    issueBand('patch', [pull(1, { kind: 'pullRequest', state }), pull(2)], {
      renderCi: badgeOf(word),
      onFollow: () => followed.push(word),
    });
  const screen = await render(RelatedBand, { band: draw('Running', 'open') });
  const [first, second] = pills();
  first.focus();

  await screen.rerender({ band: draw('Passed', 'merged') });

  expect(pills()[0]).toBe(first);
  expect(pills()[1]).toBe(second);
  expect(document.activeElement).toBe(first);
  expect(first.textContent).toContain('Merged');
  expect(first.textContent).toContain('Passed');
  expect(first.getAttribute('aria-label')).toContain('Passed');
  expect(first.querySelectorAll('.ci-pill')).toHaveLength(1);
  // What the element was given when it was first drawn stays on it.
  first.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
  expect(followed).toEqual(['Running']);
});

test('a badge is replaced only when it reads differently', async () => {
  const draw = (word: string, draft: boolean) =>
    issueBand('badge', [pull(1, { draft })], { renderCi: badgeOf(word) });
  const screen = await render(RelatedBand, { band: draw('Running', false) });
  const badge = () => document.querySelector('.linked-pr .ci-pill');
  const first = badge();

  await screen.rerender({ band: draw('Running', true) });
  expect(pills()[0].classList.contains('draft')).toBe(true);
  expect(badge()).toBe(first);

  await screen.rerender({ band: draw('Passed', true) });
  expect(badge()).not.toBe(first);
  expect(pills()[0].textContent).toBe('#1 draft Passed');

  await screen.rerender({ band: issueBand('badge', [pull(1)]) });
  expect(badge()).toBeNull();
  expect(pills()[0].textContent).toBe('#1');
});

// The row's counterpart is "a drawn badge stays until the row is drawn again".
test('the band reads live state only when the page draws it again', async () => {
  const live = new SvelteMap([['state', 'Running']]);
  const draw = () =>
    issueBand('live', [pull(1)], {
      renderCi: (pr) => badgeOf(live.get('state') ?? '')(pr),
    });
  const screen = await render(RelatedBand, { band: draw() });

  live.set('state', 'Failed');
  flushSync();
  expect(pills()[0].textContent).toBe('#1 Running');

  await screen.rerender({ band: draw() });
  expect(pills()[0].textContent).toBe('#1 Failed');
});

test('a pill added, swapped or reordered replaces the row', async () => {
  const draw = (...numbers: number[]) =>
    issueBand(
      'replace',
      numbers.map((n) => pull(n)),
    );
  const screen = await render(RelatedBand, { band: draw(1) });
  for (const numbers of [
    [1, 2],
    [1, 3],
    [3, 1],
  ]) {
    const before = pills();
    await screen.rerender({ band: draw(...numbers) });
    expect(pills()).toHaveLength(numbers.length);
    for (const pill of pills()) expect(before).not.toContain(pill);
  }
});

test('pills with no address cannot be told apart, so every draw replaces them', async () => {
  const draw = (draft: boolean) =>
    issueBand('bare', [pull(1, { pageUrl: '', draft })]);
  const screen = await render(RelatedBand, { band: draw(false) });
  const before = pills()[0];

  await screen.rerender({ band: draw(true) });
  expect(pills()[0]).not.toBe(before);
});

test('a list that names one pull request twice is drawn and patched', async () => {
  const draw = (draft: boolean) =>
    issueBand('twice', [pull(1, { draft }), pull(1, { draft })]);
  const screen = await render(RelatedBand, { band: draw(false) });
  const before = pills();
  expect(before).toHaveLength(2);

  await screen.rerender({ band: draw(true) });
  expect(pills()).toEqual(before);
  expect(before.every((p) => p.classList.contains('draft'))).toBe(true);
});

test('the toggle opens the rest, focuses the first and stays as the reader set it', async () => {
  const screen = await render(RelatedBand, {
    band: issueBand('fold', eight()),
  });
  const button = toggle() as HTMLButtonElement;
  expect(pills()).toHaveLength(6);
  expect(button.getAttribute('class')).toBe('linked-pr-more related-toggle');
  expect(button.type).toBe('button');
  expect(button.textContent).toBe('+2 more');
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(button.getAttribute('aria-label')).toBe(
    '+2 more, 2 more pull requests that will close this issue',
  );
  const chevron = button.querySelector('.related-chevron');
  expect(chevron?.getAttribute('aria-hidden')).toBe('true');
  expect(button.parentElement?.lastElementChild).toBe(button);

  button.click();
  expect(pills()).toHaveLength(8);
  expect(document.activeElement).toBe(pills()[6]);
  expect(button.textContent).toBe('Show fewer');
  expect(button.getAttribute('aria-expanded')).toBe('true');

  const shown = pills();
  await screen.rerender({
    band: issueBand('fold', eight({ draft: true })),
  });
  expect(toggle()).toBe(button);
  expect(pills()).toEqual(shown);
  expect(pills()[7].classList.contains('draft')).toBe(true);

  button.click();
  flushSync();
  expect(pills()).toHaveLength(6);
  button.click();
  flushSync();
  expect(pills()).toHaveLength(8);

  // A row drawn again from nothing is as the reader left it.
  await screen.unmount();
  await render(RelatedBand, { band: issueBand('fold', eight()) });
  expect(pills()).toHaveLength(8);
});

test('focus on the fold toggle follows a row the band draws anew', async () => {
  const nine = Array.from({ length: 9 }, (_, i) => pull(i + 1));
  const screen = await render(RelatedBand, {
    band: issueBand('fold-focus', eight()),
  });
  toggle()?.click();
  flushSync();
  const before = toggle() as HTMLButtonElement;
  before.focus();

  // Another set of pills replaces the row, and its toggle with it.
  await screen.rerender({ band: issueBand('fold-focus', nine) });
  expect(toggle()).not.toBe(before);
  expect(document.activeElement).toBe(toggle());
});

test('focus on the fold toggle goes to the dialog close button when the row no longer folds', async () => {
  const host = document.createElement('dialog');
  const close = document.createElement('button');
  close.className = 'details-close';
  host.append(close);
  document.body.append(host);
  host.show();
  try {
    const screen = await render(RelatedBand, {
      band: issueBand('fold-gone', eight()),
    });
    host.append(screen.container);
    toggle()?.click();
    flushSync();
    toggle()?.focus();

    await screen.rerender({
      band: issueBand('fold-gone', [pull(1), pull(2)]),
    });
    expect(toggle()).toBeNull();
    expect(document.activeElement).toBe(close);
  } finally {
    host.remove();
  }
});

test('a pill behind the fold is right when the fold opens', async () => {
  const screen = await render(RelatedBand, {
    band: issueBand('folded', eight()),
  });
  const button = toggle();

  await screen.rerender({
    band: issueBand('folded', eight({ draft: true })),
  });
  expect(toggle()).toBe(button);
  button?.click();
  flushSync();
  expect(pills()[7].classList.contains('draft')).toBe(true);
  expect(pills()[0].classList.contains('draft')).toBe(false);
});

// The tip beside a pill is drawn once: a patched pill keeps its own tip and
// its description, and Escape and focus still work it.
test('a patched pill keeps its tip and drops a description it has no more', async () => {
  const draw = (title: string | undefined, other?: string) => {
    const list: MentionedIssue[] = [
      { ...ticket(9, { title }), tracked: true },
      { ...ticket(10, { title: other }), tracked: true },
    ];
    return relatedBandData(
      'pull-request',
      { mentions: list },
      { mentions: mentionFold('tip', REPO, list) },
    ) as NonNullable<ReturnType<typeof relatedBandData>>;
  };
  const screen = await render(RelatedBand, { band: draw('First') });
  const [titled, bare] = pills();
  const tipHost = titled.parentElement as HTMLElement;
  expect(tipHost.getAttribute('class')).toBe('pill-tip-host');
  expect(bare.parentElement?.getAttribute('class')).toBe('linked-prs');
  expect(bare.hasAttribute('title')).toBe(false);
  const tip = tipHost.querySelector('[role="tooltip"]') as HTMLElement;
  const described = titled.getAttribute('aria-describedby');
  expect(described).toBe(tip.id);

  titled.focus({ focusVisible: true } as FocusOptions);
  expect(tipHost.hasAttribute('data-tip-shown')).toBe(true);
  await screen.rerender({ band: draw('Second') });

  expect(pills()[0]).toBe(titled);
  expect(document.activeElement).toBe(titled);
  expect(titled.title).toBe('Second\nMentioned here, does not close it');
  expect(titled.getAttribute('aria-describedby')).toBe(described);
  expect(tip.textContent).toBe('First\nMentioned here, does not close it');
  expect(tipHost.hasAttribute('data-tip-shown')).toBe(true);
  const press = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  });
  titled.dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  expect(tipHost.hasAttribute('data-tip-shown')).toBe(false);

  await screen.rerender({ band: draw(undefined) });
  expect(pills()[0]).toBe(titled);
  expect(titled.hasAttribute('title')).toBe(false);
  expect(titled.hasAttribute('aria-describedby')).toBe(false);
  expect(tipHost.contains(tip)).toBe(true);

  // A tip that is lost stays lost: its words are the first draw's, and the
  // title has moved on.
  await screen.rerender({ band: draw('Third') });
  expect(pills()[0]).toBe(titled);
  expect(titled.title).toBe('Third\nMentioned here, does not close it');
  expect(titled.hasAttribute('aria-describedby')).toBe(false);

  // A pill that had no tip gets none from a later draw of the same pills.
  await screen.rerender({ band: draw('Third', 'Late') });
  expect(pills()[1]).toBe(bare);
  expect(bare.title).toBe('Late\nMentioned here, does not close it');
  expect(bare.hasAttribute('aria-describedby')).toBe(false);
  expect(bare.parentElement?.getAttribute('class')).toBe('linked-prs');
});

// A finger opens the same tip, and a touch elsewhere closes it again; the
// four seconds and the scroll are in touch-tip.test.ts (#8308).
test('a touch opens a pill tip and a touch elsewhere closes it', async () => {
  const list: MentionedIssue[] = [
    { ...ticket(9, { title: 'First' }), tracked: true },
  ];
  await render(RelatedBand, {
    band: relatedBandData(
      'pull-request',
      { mentions: list },
      { mentions: mentionFold('tip', REPO, list) },
    ) as NonNullable<ReturnType<typeof relatedBandData>>,
  });
  const host = pills()[0].parentElement as HTMLElement;
  const touch = (target: Element, type: string) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerType: 'touch',
        bubbles: true,
        isPrimary: true,
      }),
    );
  touch(host, 'pointerover');
  touch(host, 'pointerup');
  expect(host.hasAttribute('data-tip-shown')).toBe(true);
  touch(document.body, 'pointerdown');
  expect(host.hasAttribute('data-tip-shown')).toBe(false);
});

test('a tip lost behind the fold stays lost when the fold opens', async () => {
  const draw = (title: string | undefined) => {
    const list: MentionedIssue[] = Array.from({ length: 8 }, (_, i) => ({
      ...ticket(i + 1, { title: i === 7 ? title : undefined }),
      tracked: true,
    }));
    return relatedBandData(
      'pull-request',
      { mentions: list },
      { mentions: mentionFold('tip-folded', REPO, list) },
    ) as NonNullable<ReturnType<typeof relatedBandData>>;
  };
  const screen = await render(RelatedBand, { band: draw('First') });

  await screen.rerender({ band: draw(undefined) });
  await screen.rerender({ band: draw('Second') });
  toggle()?.click();
  flushSync();

  expect(pills()[7].title).toBe('Second\nMentioned here, does not close it');
  expect(pills()[7].hasAttribute('aria-describedby')).toBe(false);
});

test('an untracked pill goes to the forge in a new tab', async () => {
  const list = [ticket(3, { repo: 'demo-owner/other' })];
  await render(RelatedBand, {
    band: relatedBandData(
      'pull-request',
      { closes: list },
      {
        closes: closingFold(
          'external',
          REPO,
          list,
          () => {},
          () => true,
        ),
      },
    ) as NonNullable<ReturnType<typeof relatedBandData>>,
  });
  const [pill] = pills();
  expect(pill.getAttribute('href')).toBe(list[0].url);
  expect(pill.getAttribute('target')).toBe('_blank');
  expect(pill.getAttribute('rel')).toBe('noopener noreferrer');
});

// Two pull requests that close one issue list the same link. The band is drawn
// again for the second one's dialog, and its pill has to follow for the second,
// not for the first whose pill it would otherwise keep (#5228).
test('the same pills for another pull request follow for that one', async () => {
  const followed: string[] = [];
  const draw = (owner: string) =>
    relatedBandData(
      'pull-request',
      { closes: [ticket(5)] },
      {
        closes: closingFold(`${owner}:dialog`, REPO, [ticket(5)], () =>
          followed.push(owner),
        ),
      },
    ) as NonNullable<ReturnType<typeof relatedBandData>>;
  const screen = await render(RelatedBand, { band: draw('first') });

  await screen.rerender({ band: draw('second') });
  const link = document.querySelector<HTMLAnchorElement>('.closing-issue');
  link?.addEventListener('click', (event) => event.preventDefault());
  link?.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );

  expect(followed).toEqual(['second']);
});

// Moved from tests/closed-issue-pill.spec.ts (#5931).
test.each(['light', 'dark'])(
  'a closed issue pill in the band is struck through, says closed and passes axe, %s',
  async (theme) => {
    document.documentElement.setAttribute('data-theme', theme);
    const closes = [ticket(10, { relation: 'closes', state: 'closed' })];
    const { container } = await render(RelatedBand, {
      band: relatedBandData(
        'pull-request',
        { closes },
        { closes: closingFold('closed', REPO, closes, () => {}) },
      ) as NonNullable<ReturnType<typeof relatedBandData>>,
    });

    const all = document.querySelectorAll<HTMLElement>('a.closing-issue');
    expect(all).toHaveLength(1);
    const [pill] = all;
    const word = pill.querySelector('.linked-pr-closed') as HTMLElement;
    expect(word.textContent).toBe('closed');
    expect(getComputedStyle(word).textDecorationLine).toBe('none');
    expect(
      getComputedStyle(pill.querySelector('.linked-pr-struck') as Element)
        .textDecorationLine,
    ).toBe('line-through');
    expect(pill.getAttribute('aria-label')).toBe(
      'Closes: #10, closed, opens the issue',
    );
    const { violations } = await axe.run(container, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    document.documentElement.removeAttribute('data-theme');
  },
);

const closedFold = async (key: string) => {
  localStorage.removeItem(OPEN_KEY);
  await render(RelatedBand, { band: issueBand(key, [pull(1)]) });
};
const click = () => {
  heading()?.click();
  flushSync();
};
const blockStorage = () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
};

test('starts closed', async () => {
  await closedFold('fold-a');
  expect(heading()?.getAttribute('aria-expanded')).toBe('false');
});

test('closed, it hides the rows', async () => {
  await closedFold('fold-a2');
  expect(rowsShown()).toBe(false);
});

test('the heading shows the title and the count', async () => {
  await closedFold('fold-a3');
  expect(heading()?.textContent).toMatch(/Related\s*1/);
});

test('a click opens it', async () => {
  await closedFold('fold-a4');
  click();
  expect(rowsShown()).toBe(true);
});

test('an open section says so', async () => {
  await closedFold('fold-a5');
  click();
  expect(heading()?.getAttribute('aria-expanded')).toBe('true');
});

test('a second click closes it', async () => {
  await closedFold('fold-a6');
  click();
  click();
  expect(rowsShown()).toBe(false);
});

test('the choice is kept for the next dialog', async () => {
  await closedFold('fold-b');
  click();
  document.body.innerHTML = '';
  await render(RelatedBand, { band: issueBand('fold-c', [pull(2)]) });
  expect(heading()?.getAttribute('aria-expanded')).toBe('true');
});

test('without browser storage it starts closed', async () => {
  blockStorage();
  await closedFold('fold-d');
  expect(heading()?.getAttribute('aria-expanded')).toBe('false');
});

test('without browser storage it still opens', async () => {
  blockStorage();
  await closedFold('fold-d2');
  click();
  expect(heading()?.getAttribute('aria-expanded')).toBe('true');
});

test('is clean for axe when closed', async () => {
  await closedFold('fold-e');
  expect((await axe.run(document.body)).violations).toEqual([]);
});

test('is clean for axe when open', async () => {
  await closedFold('fold-e2');
  click();
  expect((await axe.run(document.body)).violations).toEqual([]);
});
