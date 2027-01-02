import axe from 'axe-core';
import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { teachShippedForges } from '../../data/forges-fixture';
import DetailsHeader from './DetailsHeader.svelte';
import { adopt } from './header.js';
import { reactiveProps } from './header-props.svelte.js';

beforeEach(teachShippedForges);

// The header's contract: it words the forge, repository, number and title it
// is given, draws the row's own status nodes, names the filer, and calls
// `onClose` from its Close button. The dialog that holds it is covered by its
// stories and journeys.

const mounted: ReturnType<typeof mount>[] = [];

const glyph = createRawSnippet(() => ({
  render: () => '<svg class="merged-glyph"></svg>',
}));

type Props = Parameters<typeof DetailsHeader>[1];

function draw(over: Partial<Props> = {}) {
  const onClose = vi.fn();
  const el = document.body.appendChild(document.createElement('div'));
  const props = reactiveProps({
    target: {
      forge: 'github',
      repo: 'acme/widgets',
      url: 'https://github.com/acme/widgets/pull/7',
    },
    title: 'Fix the `parser` crash',
    refText: '#7',
    stateWord: null,
    byline: null,
    brokenFilerAvatar: false,
    mergedGlyph: glyph,
    onClose,
    ...over,
  } as Props);
  mounted.push(mount(DetailsHeader, { target: el, props }));
  flushSync();
  return { el, onClose, props };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('words the forge, one "Open on <forge>" link to the item, and the title', () => {
  const { el } = draw();

  expect(el.querySelector('.forge-badge')?.textContent?.trim()).toBe('GitHub');
  const links = el.querySelectorAll<HTMLAnchorElement>('a.open-on-forge');
  expect(links.length).toBe(1);
  const open = links[0];
  expect(open.getAttribute('href')).toBe(
    'https://github.com/acme/widgets/pull/7',
  );
  expect(open.target).toBe('_blank');
  expect(open.rel).toBe('noopener noreferrer');
  expect(open.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Open on GitHub (opens in a new tab)',
  );
  // It means to leave, so the in-app link rule passes it by (#7205).
  expect(open.hasAttribute('data-forge-link')).toBe(true);
  expect(open.querySelector('svg.forge-mark')?.getAttribute('data-mark')).toBe(
    'github',
  );
  expect(open.querySelector('svg.external-icon')).not.toBeNull();
  // It is the only link to the forge: the reference is plain text (#8250).
  expect(el.querySelectorAll('a[href^="https://github.com/"]').length).toBe(1);
  expect(el.querySelector('a.ref-link')).toBeNull();
  expect(el.querySelector('.details-reference')?.textContent?.trim()).toBe(
    'acme/widgets #7',
  );
  const title = el.querySelector('h2.details-title');
  expect(title?.querySelector('code.title-code')?.textContent?.trim()).toBe(
    'parser',
  );
});

test('the button names the forge the item is on', () => {
  const { el } = draw({
    target: {
      forge: 'github',
      repo: 'acme/widgets',
      url: 'https://github.com/acme/widgets/pull/7',
    },
  });

  expect(
    el.querySelector('a.open-on-forge')?.textContent?.replace(/\s+/g, ' '),
  ).toContain('Open on GitHub');
});

test('the pill has its own line and the reference text sits below it', () => {
  const { el } = draw();

  const pill = el.querySelector('.details-ref .forge-badge') as HTMLElement;
  const ref = el.querySelector('.details-reference') as HTMLElement;
  expect(ref.getBoundingClientRect().top).toBeGreaterThanOrEqual(
    pill.getBoundingClientRect().bottom,
  );
});

test('on desktop the button sits beside Close, 32px tall', async () => {
  await page.viewport(1280, 800);
  const { el } = draw();

  const open = el.querySelector('a.open-on-forge') as HTMLElement;
  const close = el.querySelector('.details-close') as HTMLElement;
  const box = open.getBoundingClientRect();
  const closeBox = close.getBoundingClientRect();
  expect(box.right).toBeLessThanOrEqual(closeBox.left);
  expect(Math.abs(box.top - closeBox.top)).toBeLessThan(2);
  expect(box.height).toBe(32);
});

test('on a phone the button sits under the title, 44px tall', async () => {
  await page.viewport(390, 800);
  const { el } = draw();

  const open = el.querySelector('a.open-on-forge') as HTMLElement;
  const title = el.querySelector('h2.details-title') as HTMLElement;
  const box = open.getBoundingClientRect();
  expect(box.top).toBeGreaterThanOrEqual(title.getBoundingClientRect().bottom);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.right).toBeLessThanOrEqual(390);
});

test('in a short phone window the button sits beside Close and adds no row', async () => {
  await page.viewport(740, 320);
  const { el } = draw();

  const open = el.querySelector('a.open-on-forge') as HTMLElement;
  const close = el.querySelector('.details-close') as HTMLElement;
  const box = open.getBoundingClientRect();
  expect(box.right).toBeLessThanOrEqual(close.getBoundingClientRect().left);
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(Math.abs(box.top - close.getBoundingClientRect().top)).toBeLessThan(2);
});

test('at 320px the long repository name wraps and nothing overflows', async () => {
  await page.viewport(320, 800);
  const repo = `some-organisation-with-a-long-name/${'a-very-long-repository-name-'.repeat(2)}end`;
  const { el } = draw({
    target: {
      forge: 'github',
      repo,
      url: `https://github.com/${repo}/pull/7`,
    },
  });

  const header = el.querySelector('.details-header') as HTMLElement;
  expect(header.scrollWidth).toBeLessThanOrEqual(header.clientWidth);
  const box = (
    el.querySelector('a.open-on-forge') as HTMLElement
  ).getBoundingClientRect();
  expect(box.right).toBeLessThanOrEqual(320);
});

test('the forge pill swaps its dot for the forge mark and keeps its word', () => {
  const { el } = draw();

  const pill = el.querySelector('.details-ref .forge-badge');
  const mark = pill?.querySelector('svg.forge-mark');
  expect(mark?.getAttribute('data-mark')).toBe('github');
  expect(mark?.getAttribute('aria-hidden')).toBe('true');
  expect(pill?.querySelector('.dot')).toBeNull();
  expect(pill?.textContent?.trim()).toBe('GitHub');
});

test('a forge with no mark shows its word alone, with no dot', () => {
  const { el } = draw({
    target: {
      forge: 'nomark',
      repo: 'acme/widgets',
      url: 'https://example.test/acme/widgets/pull/7',
    },
  });

  const pill = el.querySelector('.details-ref .forge-badge');
  expect(pill?.querySelector('svg.forge-mark')).toBeNull();
  expect(pill?.querySelector('.dot')).toBeNull();
  expect(pill?.textContent?.trim()).toBe('nomark');
});

test('a release has the same button, to the release', () => {
  const { el } = draw({
    refText: 'v1.2.0',
    target: {
      forge: 'github',
      repo: 'acme/widgets',
      url: 'https://github.com/acme/widgets/releases/tag/v1.2.0',
    },
  });

  const links = [...el.querySelectorAll<HTMLAnchorElement>('a.open-on-forge')];
  expect(links.map((a) => a.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
    'Open on GitHub (opens in a new tab)',
  ]);
  expect(links[0]?.getAttribute('href')).toBe(
    'https://github.com/acme/widgets/releases/tag/v1.2.0',
  );
  expect(el.querySelector('.details-reference')?.textContent?.trim()).toBe(
    'acme/widgets v1.2.0',
  );
});

test('an address that is not a web address draws no button and leaves the reference as text', () => {
  const { el } = draw({
    target: { forge: 'github', repo: 'acme/widgets', url: 'nonsense' },
  });

  expect(el.querySelector('a.open-on-forge')).toBeNull();
  expect(el.querySelector('a[href]')).toBeNull();
  expect(el.querySelector('.details-reference')?.textContent).toContain(
    'acme/widgets #7',
  );
});

test('draws the row built status and attribute nodes as they are', () => {
  const state = document.createElement('div');
  state.className = 'row-state';
  const attributes = document.createElement('div');
  attributes.className = 'row-attributes';
  attributes.append('auto-merge');
  const { el } = draw({
    target: {
      forge: 'github',
      repo: 'acme/widgets',
      url: 'https://github.com/acme/widgets/pull/7',
      status: { state, attributes },
    },
  });

  expect(el.querySelector('.details-status')?.firstChild).toBe(state);
  expect(el.querySelector('.details-attributes')?.firstChild).toBe(attributes);
  expect(el.querySelector('.details-state')).toBeNull();
});

test('a header with no row words its own state chip', () => {
  const { el } = draw({ stateWord: 'Closed' });

  const group = el.querySelector('.details-state');
  expect(group?.getAttribute('role')).toBe('group');
  expect(group?.getAttribute('aria-label')).toBe('Status');
  expect(group?.textContent).toContain('Closed');
});

test('a merged chip draws the merge glyph', () => {
  const { el } = draw({ stateWord: 'Merged' });

  expect(el.querySelector('.details-state')?.textContent).toContain('Merged');
  expect(el.querySelector('.merged-glyph')).not.toBeNull();
});

test('while the state is on its way the chip is held, hidden from readers', () => {
  const { el } = draw({ stateWord: '' });

  const held = el.querySelector('.details-state');
  expect(held?.getAttribute('role')).toBeNull();
  expect(held?.getAttribute('aria-hidden')).toBe('true');
  expect(held?.textContent).toContain('Open');
  expect(held?.querySelector('.attr-chip')?.classList.contains('held')).toBe(
    true,
  );
});

test('names the filer, linked to their page when there is an address', () => {
  const { el } = draw({
    byline: {
      label: 'Filed by',
      name: 'octocat',
      url: 'https://github.com/octocat',
    },
  });

  const author = el.querySelector('.details-author');
  expect(author?.querySelector('span')?.textContent).toBe('Filed by');
  const link = author?.querySelector<HTMLAnchorElement>('a.filer-link');
  expect(link?.getAttribute('href')).toBe('https://github.com/octocat');
  expect(link?.querySelector('.filer-name')?.textContent).toBe('octocat');
  expect(link?.target).toBe('_blank');
  expect(link?.rel).toBe('noopener noreferrer');
});

test('a filer with no address is plain text', () => {
  const { el } = draw({ byline: { label: 'Opened by', name: 'ghost' } });

  expect(el.querySelector('a.filer-link')).toBeNull();
  expect(el.querySelector('.details-author .filer-name')?.textContent).toBe(
    'ghost',
  );
});

test('a filer avatar that fails is dropped and remembered', () => {
  const { el, props } = draw({
    byline: {
      label: 'Filed by',
      name: 'octocat',
      avatar: 'https://avatars.githubusercontent.com/u/1',
    },
  });

  const img = el.querySelector<HTMLImageElement>('img.filer-avatar');
  expect(img).not.toBeNull();
  img?.dispatchEvent(new Event('error'));
  flushSync();

  expect(el.querySelector('img.filer-avatar')).toBeNull();
  expect(props.brokenFilerAvatar).toBe(true);
});

test('Close calls onClose', () => {
  const { el, onClose } = draw();

  el.querySelector<HTMLButtonElement>('button.details-close')?.click();

  expect(onClose).toHaveBeenCalledOnce();
  expect(
    el.querySelector('button.details-close')?.getAttribute('aria-label'),
  ).toBe('Close details');
});

test('adopt puts content in an empty node and keeps it, and its focus, there', () => {
  const content = document.createElement('button');
  const node = document.body.appendChild(document.createElement('div'));

  adopt(content)(node);
  content.focus();
  adopt(content)(node);

  expect(node.firstChild).toBe(content);
  expect(node.childNodes.length).toBe(1);
  expect(document.activeElement).toBe(content);
});

test('adopt replaces what else the node held', () => {
  const content = document.createElement('div');
  const node = document.createElement('div');
  node.append(content, document.createElement('span'));

  adopt(content)(node);

  expect(node.childNodes.length).toBe(1);
  expect(node.firstChild).toBe(content);
});

test('the ⋯ button sits beside Close only when there are actions for it', () => {
  const none = draw();
  expect(none.el.querySelector('#details-actions-button')).toBeNull();

  const some = draw({
    actionsMenu: [
      [{ id: 'a', label: 'Hide', pending: false, reason: '', run: vi.fn() }],
    ],
  });
  const more = some.el.querySelector('#details-actions-button');
  expect(
    more?.parentElement?.nextElementSibling?.classList.contains(
      'details-close',
    ),
  ).toBe(true);
});

const outsider = {
  forge: 'github',
  repo: 'acme/widgets',
  url: 'https://github.com/acme/widgets/pull/7',
};

test("someone else's item is marked in the header, by the row's own rule", () => {
  const { el } = draw({ target: { ...outsider, authorIsMe: false } });

  expect(
    el.querySelector('.details-meta .attr-chip.outside')?.textContent?.trim(),
  ).toBe('Outside contributor');
});

test('a first contribution says so', () => {
  const { el } = draw({
    target: { ...outsider, authorIsMe: false, firstContribution: true },
  });

  expect(el.querySelector('.attr-chip.outside')?.textContent?.trim()).toBe(
    'First-time contributor',
  );
});

test('my own item and a bot carry no mark', () => {
  const mine = draw({ target: { ...outsider, authorIsMe: true } });
  const bot = draw({
    target: { ...outsider, authorIsMe: false, authorIsBot: true },
  });
  const unknown = draw({ target: outsider });

  expect(mine.el.querySelector('.attr-chip.outside')).toBeNull();
  expect(bot.el.querySelector('.attr-chip.outside')).toBeNull();
  expect(unknown.el.querySelector('.attr-chip.outside')).toBeNull();
});

const DAY = 24 * 3600_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

test('the header says how long an outside contributor has waited', () => {
  const { el } = draw({
    target: {
      ...outsider,
      authorIsMe: false,
      createdAt: daysAgo(5),
      commentCount: 0,
    },
  });

  expect(
    el.querySelector('.details-meta .attr-chip.outside')?.textContent?.trim(),
  ).toBe('Outside contributor · no reply for 5 days');
});

test('the wait counts from the last comment, and says one day in the singular', () => {
  const { el } = draw({
    target: {
      ...outsider,
      authorIsMe: false,
      createdAt: daysAgo(30),
      commentCount: 2,
      lastCommentAt: daysAgo(2),
      lastCommentIsMe: false,
    },
  });

  expect(el.querySelector('.attr-chip.outside')?.textContent?.trim()).toBe(
    'Outside contributor · no reply for 2 days',
  );
});

test('no wait is shown after my reply, or where the forge reports no comments', () => {
  const answered = draw({
    target: {
      ...outsider,
      authorIsMe: false,
      createdAt: daysAgo(9),
      commentCount: 1,
      lastCommentAt: daysAgo(8),
      lastCommentIsMe: true,
    },
  });
  const silent = draw({
    target: { ...outsider, authorIsMe: false, createdAt: daysAgo(9) },
  });
  const fresh = draw({
    target: {
      ...outsider,
      authorIsMe: false,
      createdAt: daysAgo(0.5),
      commentCount: 0,
    },
  });

  for (const { el } of [answered, silent, fresh]) {
    expect(el.querySelector('.attr-chip.outside')?.textContent?.trim()).toBe(
      'Outside contributor',
    );
  }
});

test('the longer chip stays inside the header at 390px, 768px and desktop', async () => {
  for (const width of [390, 768, 1280]) {
    await page.viewport(width, 800);
    const { el } = draw({
      target: {
        ...outsider,
        authorIsMe: false,
        createdAt: daysAgo(120),
        commentCount: 0,
      },
    });
    const chip = el.querySelector('.attr-chip.outside') as HTMLElement;
    const header = el.querySelector('.details-header') as HTMLElement;
    expect(chip.textContent?.trim()).toBe(
      'Outside contributor · no reply for 120 days',
    );
    expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(
      header.getBoundingClientRect().right,
    );
    expect(header.scrollWidth).toBeLessThanOrEqual(header.clientWidth);
  }
});

test('my own item carries no wait', () => {
  const { el } = draw({
    target: {
      ...outsider,
      authorIsMe: true,
      createdAt: daysAgo(9),
      commentCount: 0,
    },
  });

  expect(el.querySelector('.attr-chip.outside')).toBeNull();
});

test('the mark passes axe', async () => {
  const { el } = draw({ target: { ...outsider, authorIsMe: false } });
  const result = await axe.run(el.querySelector('.details-meta') as Element, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  });

  expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
