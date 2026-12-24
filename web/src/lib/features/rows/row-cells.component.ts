import { type ComponentProps, flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  type ClosingIssue,
  closingPillId,
  closingRow,
} from '#lib/closing-issues.js';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '#lib/forges.js';
import {
  type LinkedPullRequest,
  linkedRow,
} from '#lib/linked-pull-requests.js';
import { rowClaim } from '#lib/row-claim.js';
import { createTitleHover } from '#lib/title-hover.js';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import { createDrawnParts } from '#lib/ui/drawn-parts.js';
import ItemPills from '#lib/ui/ItemPills.svelte';
import type { PillRow } from '#lib/ui/pill-model.js';
import { teachShippedForges } from '../../forges-fixture';
import AuthorAndTimes from './AuthorAndTimes.svelte';
import { createRowCells } from './index.js';
import ReleaseDetails from './ReleaseDetails.svelte';
import RepositoryCell from './RepositoryCell.svelte';
import ReviewPill from './ReviewPill.svelte';
import { createRowChips } from './row-chips.js';
import StackLines from './StackLines.svelte';
import TitleAndLabels from './TitleAndLabels.svelte';

beforeEach(teachShippedForges);

// The parts of a row, each drawn on its own.

const item = {
  forge: 'github',
  author: 'demo-user',
  authorUrl: 'https://example.com/demo-user',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
};

const titleHover = createTitleHover();
const ref = {
  forge: 'github',
  repo: 'demo-owner/demo-repo',
  subject: 'pull-request',
  number: 7,
} as const;
const prefetched: unknown[] = [];
const ago = (iso: string) => `at ${iso.slice(8, 10)}`;
const prefetch = {
  enter: (entered: unknown) => prefetched.push(entered),
  leave: () => prefetched.push('leave'),
};
const cells = createRowCells({ ago, titleHover, prefetch });
const parts = createDrawnParts();

type StackProps = ComponentProps<typeof StackLines>;
const drawStack = (el: HTMLElement, props: StackProps) =>
  part(mount(StackLines, { target: el, props }));

const mounted: ReturnType<typeof mount>[] = [];
// Takes a part drawn on its own, to be let go of after the test.
function part(drawn: ReturnType<typeof mount>) {
  mounted.push(drawn);
}

function host(): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

const drawTimes = (
  el: HTMLElement,
  fields?: { author: boolean },
  over: Partial<ComponentProps<typeof AuthorAndTimes>> = {},
) =>
  part(
    mount(AuthorAndTimes, {
      target: el,
      props: { ago, titleHover, item, fields, ...over },
    }),
  );

const drawRepo = (
  el: HTMLElement,
  shown: { forge: string; repo: string },
  logo: string | undefined,
  fields?: { forge: boolean; repo: boolean; logo: boolean },
) =>
  part(
    mount(RepositoryCell, {
      target: el,
      props: { titleHover, item: shown, logoUrl: logo, fields },
    }),
  );

const drawRelease = (el: HTMLElement, shown: { title: string }) =>
  part(mount(ReleaseDetails, { target: el, props: { item: shown } }));

const drawPills = <T>(
  el: HTMLElement,
  row: PillRow<T> | PillRow<T>[],
  onopen: (item: T, triggerId: string) => void,
  onmore?: (triggerId: string) => void,
) =>
  part(
    mount(ItemPills<T>, {
      target: el,
      props: { rows: Array.isArray(row) ? row : [row], onopen, onmore },
    }),
  );

// The server sends each forge's badge tone; the badge reads it from there.
beforeEach(() => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { badgeTone: 'slate' } },
  ]);
});
afterEach(resetForgeCapabilities);

afterEach(async () => {
  await Promise.all(mounted.splice(0).map((each) => unmount(each)));
  parts.destroy();
  cells.destroy();
  document.body.replaceChildren();
  prefetched.length = 0;
});

test('draws one Activity cell: the author, then one dated line', () => {
  const el = host();
  drawTimes(el);

  expect([...el.children].map((c) => c.classList[0])).toEqual(['activity']);
  const cell = el.firstElementChild as HTMLElement;
  expect(
    [...cell.children].map((c) =>
      c.classList.value
        .split(' ')
        .slice(0, 2)
        .join(' ')
        .replace(/ svelte-\S+/, ''),
    ),
  ).toEqual(['author has-avatar', 'activity-when']);
  expect(cell.querySelector('.author')?.textContent?.trim()).toBe('demo-user');
  // The word and the age, no caption.
  expect(cell.querySelector('.activity-when')?.textContent).toContain(
    'updated at 02',
  );
  expect(cell.querySelector('.time-label')).toBeNull();
  expect(el.querySelector('a.author-link')?.getAttribute('href')).toBe(
    item.authorUrl,
  );
});

test('the date is a time element holding the exact value', () => {
  const el = host();
  drawTimes(el);

  const time = el.querySelector('time') as HTMLTimeElement;
  expect(time.getAttribute('datetime')).toBe(item.updatedAt);
  expect(time.textContent).toBe('at 02');
});

test('sorted by Created, the line says opened and holds the created time', () => {
  const el = host();
  drawTimes(el, undefined, { dated: 'created' });

  expect(el.querySelector('.activity-when')?.textContent).toContain(
    'opened at 01',
  );
  expect(el.querySelector('time')?.getAttribute('datetime')).toBe(
    item.createdAt,
  );
});

test('the link is named by the visible name, with a bot tag after a bot', () => {
  const el = host();
  drawTimes(el, undefined, {
    item: { ...item, author: 'dependabot[bot]' },
  });

  const link = el.querySelector('a.author-link') as HTMLElement;
  expect(link.hasAttribute('aria-label')).toBe(false);
  expect(link.querySelector('.author-name')?.textContent?.trim()).toBe(
    'dependabot',
  );
  expect(link.querySelector('.bot-tag')?.textContent).toBe('bot');
  expect(link.textContent).not.toContain('[bot]');
});

test('an ordinary author has no bot tag', () => {
  const el = host();
  drawTimes(el);
  expect(el.querySelector('.bot-tag')).toBeNull();
});

test('the tip holds both exact times and is described by the date', () => {
  const el = host();
  drawTimes(el);

  const when = el.querySelector('.when-tip-host') as HTMLElement;
  const tip = when.querySelector('.when-tip') as HTMLElement;
  expect(when.getAttribute('aria-describedby')).toBe(tip.id);
  expect(tip.textContent).toContain('Opened');
  expect(tip.textContent).toContain('Updated');
  expect(tip.textContent).toContain('Jan 1');
  // Hidden until hover or focus, but in the page for a screen reader.
  expect(when.hasAttribute('data-tip-shown')).toBe(false);
});

test('keyboard focus shows the tip and Escape dismisses it, keeping focus', async () => {
  const el = host();
  drawTimes(el);
  const when = el.querySelector('.when-tip-host') as HTMLElement;

  when.focus();
  flushSync();
  expect(when.hasAttribute('data-tip-shown')).toBe(true);

  const pressed = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  });
  when.dispatchEvent(pressed);
  flushSync();
  expect(when.hasAttribute('data-tip-shown')).toBe(false);
  expect(pressed.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(when);
});

test('hovering shows the tip, Escape dismisses it, leaving brings it back', () => {
  const el = host();
  drawTimes(el);
  const when = el.querySelector('.when-tip-host') as HTMLElement;

  when.dispatchEvent(new MouseEvent('mouseenter'));
  flushSync();
  expect(when.hasAttribute('data-tip-shown')).toBe(true);

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  flushSync();
  expect(when.hasAttribute('data-tip-shown')).toBe(false);

  when.dispatchEvent(new MouseEvent('mouseleave'));
  when.dispatchEvent(new MouseEvent('mouseenter'));
  flushSync();
  expect(when.hasAttribute('data-tip-shown')).toBe(true);
});

const repo = { forge: 'github', repo: 'demo-owner/demo-repo' };
const logoUrl = 'https://avatars.githubusercontent.com/u/1';

test('draws the forge mark, logo and name into the host', () => {
  const el = host();
  drawRepo(el, repo, logoUrl);

  expect(el.querySelector('.repo > .forge-mark-cell > svg')).not.toBeNull();
  expect(el.querySelector('.repo > img.repo-logo + .repo-name')).not.toBeNull();
  // No whitespace: the name follows the forge's label directly.
  expect(el.textContent).toBe('GitHubdemo-owner/demo-repo');
});

// The badge's class names its forge and nothing else, so no style of the
// cell's may reach it and add a scoping class.
test('the forge badge carries only its own classes', () => {
  registerForgeCapabilities([
    {
      forge: 'plainforge',
      capabilities: { label: 'Plain', badgeTone: 'slate' },
    },
  ]);
  const el = host();
  drawRepo(el, { ...repo, forge: 'plainforge' }, logoUrl);

  expect(el.querySelector('.forge-badge')?.className).toBe(
    'forge-badge tone-slate',
  );
  expect(el.querySelector('.forge-badge > span')?.className).toBe('dot');
});

test('a logo that fails to load leaves the name alone', async () => {
  const el = host();
  drawRepo(el, repo, logoUrl);

  el.querySelector('img')?.dispatchEvent(new Event('error'));

  await expect.poll(() => el.querySelector('img')).toBeNull();
  expect(el.querySelector('.repo-name')?.textContent).toBe(repo.repo);
});

// A redraw shortly after a failed load doesn't ask for the logo again (#5124).
// Its own URL: a failure is remembered for the whole page.
test('a failed logo is not requested again on redraw', async () => {
  const url = 'https://avatars.githubusercontent.com/u/2';
  const first = host();
  drawRepo(first, repo, url);
  first.querySelector('img')?.dispatchEvent(new Event('error'));
  await expect.poll(() => first.querySelector('img')).toBeNull();

  const second = host();
  drawRepo(second, repo, url);

  expect(second.querySelector('img')).toBeNull();
  expect(second.querySelector('.repo-name')?.textContent).toBe(repo.repo);
});

test("a click on the name goes to the row's title, and a drag does not", async () => {
  const row = host();
  row.className = 'row';
  drawRepo(row, repo, undefined);
  const title = document.createElement('button');
  title.className = 'title';
  row.appendChild(title);
  const passedOn: boolean[] = [];
  title.addEventListener('click', (event) => passedOn.push(event.ctrlKey));
  // Listeners go on just after the mount.
  await Promise.resolve();
  const at = (type: string, clientX: number) =>
    row.querySelector('.repo-name')?.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        clientX,
        detail: 1,
        ctrlKey: true,
      }),
    );

  at('pointerdown', 0);
  at('click', 0);
  at('pointerdown', 0);
  at('click', 40);

  expect(passedOn).toEqual([true]);
});

const pr = {
  number: 7,
  title: 'chore(main): release 0.74.2',
  behind: true,
  labels: [
    { name: 'Bug', color: 'd73a4a' },
    { name: 'docs', color: '' },
    { name: 'third', color: 'ededed' },
    { name: 'fourth', color: 'ededed' },
  ],
};

function drawTitle(
  el: HTMLElement,
  over: Partial<ComponentProps<typeof TitleAndLabels>> = {},
) {
  const opened: string[] = [];
  part(
    mount(TitleAndLabels, {
      target: el,
      props: {
        titleHover,
        prefetch,
        item: pr,
        triggerId: 'details-trigger-x',
        detailsRef: ref,
        onOpen: (id) => opened.push(id),
        ...over,
      },
    }),
  );
  return { opened };
}

test('draws the open button, two label chips and a counted +N at once', () => {
  const el = host();
  drawTitle(el);

  const title = el.querySelector('button.title') as HTMLButtonElement;
  expect(title.type).toBe('button');
  expect(title.id).toBe('details-trigger-x');
  expect(title.getAttribute('aria-label')).toBe(`#7 ${pr.title}`);
  expect(title.querySelector('.title-text > .num')?.textContent).toBe('#7');
  // One real space, and nothing else between the parts or the chips.
  expect(el.textContent).toBe(`#7 ${pr.title}Bugdocs+2`);
});

test('a label chip shows its colour as a dot, filtered or not', () => {
  const el = host();
  drawTitle(el);
  const [bug, docs] = el.querySelectorAll('.label-chip');

  // Neither the chip nor the label it names carries a "picked" state.
  expect(bug?.classList.contains('active')).toBe(false);
  expect(bug?.getAttribute('style')).toBe('--label-dot: #d73a4a;');
  expect(docs?.hasAttribute('style')).toBe(false);
  // A label in the popover wears its dot as a row's chip does.
  more(el)?.click();
  flushSync();
  expect(
    popover(el)?.querySelectorAll('.label-chip')[2]?.getAttribute('style'),
  ).toBe('--label-dot: #ededed;');
});

test('a chip has no solid accent fill, whatever the label filter (#6949)', () => {
  const el = host();
  drawTitle(el);
  const chip = el.querySelector('.label-chip') as HTMLElement;
  // Not the solid accent fill the chip had when it matched (#6851).
  expect(getComputedStyle(chip).backgroundColor).toBe('rgba(0, 0, 0, 0)');
});

function more(el: HTMLElement) {
  return el.querySelector<HTMLButtonElement>('button.label-more');
}

function popover(el: HTMLElement) {
  return el.querySelector<HTMLElement>('.label-popover');
}

test('two labels or fewer have no +N, and nothing is cut', () => {
  for (const labels of [[], [{ name: 'a' }], [{ name: 'a' }, { name: 'b' }]]) {
    const el = host();
    drawTitle(el, { item: { ...pr, labels } });
    expect(el.querySelectorAll('.label-chip')).toHaveLength(labels.length);
    expect(more(el)).toBeNull();
  }
});

test('+N is a button named by its count, closed until it is pressed', () => {
  const el = host();
  drawTitle(el);
  const button = more(el);
  expect(button?.textContent?.trim()).toBe('+2');
  expect(button?.getAttribute('aria-label')).toBe('2 more labels');
  expect(button?.getAttribute('aria-expanded')).toBe('false');

  const one = host();
  drawTitle(one, {
    item: { ...pr, labels: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] },
  });
  expect(more(one)?.getAttribute('aria-label')).toBe('1 more label');
});

test('the +N popover lists every label as plain text, on click only', () => {
  const el = host();
  drawTitle(el);
  more(el)?.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
  flushSync();
  expect(popover(el)?.matches(':popover-open')).not.toBe(true);

  more(el)?.click();
  flushSync();
  expect(more(el)?.getAttribute('aria-expanded')).toBe('true');
  const chips = [...(popover(el)?.querySelectorAll('.label-chip') ?? [])];
  expect(chips.map((chip) => chip.textContent?.trim())).toEqual([
    'Bug',
    'docs',
    'third',
    'fourth',
  ]);
  expect(popover(el)?.querySelectorAll('button')).toHaveLength(0);

  // The button toggles it shut again.
  more(el)?.click();
  flushSync();
  expect(more(el)?.getAttribute('aria-expanded')).toBe('false');
});

test('Escape closes the popover and focus returns to +N', () => {
  const el = host();
  drawTitle(el);
  more(el)?.click();
  flushSync();
  more(el)?.focus();

  popover(el)?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
  flushSync();
  expect(more(el)?.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(more(el));
});

test('a press outside closes the popover', () => {
  const el = host();
  drawTitle(el);
  more(el)?.click();
  flushSync();

  document.body.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true }),
  );
  flushSync();
  expect(more(el)?.getAttribute('aria-expanded')).toBe('false');
});

test('a scoped label draws its scope muted inside the whole name', () => {
  const el = host();
  drawTitle(el, { item: { ...pr, labels: [{ name: 'kind/bug' }] } });
  const chip = el.querySelector('.label-chip');
  expect(chip?.querySelector('.label-scope')?.textContent).toBe('kind/');
  expect(chip?.textContent?.trim()).toBe('kind/bug');
});

test('a label chip is plain text: no button, link, role, name, tab stop or press state', () => {
  const el = host();
  drawTitle(el);

  for (const chip of el.querySelectorAll('.label-chip')) {
    expect(chip.tagName).toBe('SPAN');
    for (const attr of ['role', 'tabindex', 'aria-label', 'aria-pressed']) {
      expect(chip.hasAttribute(attr), attr).toBe(false);
    }
  }
  expect(el.querySelectorAll('button.label-chip, a.label-chip')).toHaveLength(
    0,
  );
});

test('the title opens its dialog', () => {
  const el = host();
  const { opened } = drawTitle(el);

  el.querySelector<HTMLElement>('button.title')?.click();

  expect(opened).toEqual(['details-trigger-x']);
  expect(prefetched).toEqual(['leave']);
});

test('a drag across the title does not open it', async () => {
  const el = host();
  const { opened } = drawTitle(el);
  // Listeners go on just after the mount.
  await Promise.resolve();
  const title = el.querySelector('button.title');
  const at = (type: string, clientX: number) =>
    title?.dispatchEvent(
      new MouseEvent(type, { bubbles: true, clientX, detail: 1 }),
    );

  at('pointerdown', 0);
  at('click', 40);

  expect(opened).toEqual([]);
});

test('resting on the title reads its details early, and focus does at once', async () => {
  const el = host();
  drawTitle(el);
  const title = el.querySelector('button.title') as HTMLButtonElement;

  // The board focuses a row's title in the same turn it draws it.
  title.focus();
  title.blur();
  await Promise.resolve();
  title.dispatchEvent(new PointerEvent('pointerenter'));
  title.dispatchEvent(new PointerEvent('pointerleave'));

  expect(prefetched).toEqual([ref, 'leave', ref, 'leave']);
});

test('draws the release version as a tag link after what is there', () => {
  const el = host();
  drawTitle(el);
  el.appendChild(document.createElement('hr'));
  drawRelease(el, pr);

  const link = el.querySelector('hr + button.release-version');
  expect(link?.textContent?.trim()).toBe('v0.74.2');
  expect(link?.querySelector('svg')).not.toBeNull();
  expect(link?.getAttribute('aria-label')).toBe(
    'Release v0.74.2, open details',
  );
});

test('the release version is the ref chip the Branches page draws (#8252)', () => {
  const el = host();
  drawRelease(el, pr);

  const chip = el.querySelector('button.release-version .ref-chip');
  expect(chip?.textContent?.trim()).toBe('v0.74.2');
  expect(chip?.querySelector('svg.attr-icon')).not.toBeNull();
});

test('the version link opens the row, as a click on its title does', () => {
  const el = host();
  const opened: string[] = [];
  el.className = 'row';
  drawTitle(el);
  const title = el.querySelector('.title') as HTMLElement;
  title.addEventListener('click', () => opened.push('title'));
  drawRelease(el, pr);

  (el.querySelector('button.release-version') as HTMLElement).click();

  expect(opened).toEqual(['title']);
});

test('a behind release draws no standing note about it', () => {
  const el = host();
  drawRelease(el, { title: pr.title });

  expect(el.querySelector('.release-behind-note')).toBeNull();
  expect(el.textContent).not.toMatch(/Behind the base branch/);
});

test('a repository cell leads with the forge logo, named for a screen reader (#7860)', () => {
  const el = host();
  drawRepo(el, repo, undefined);

  const mark = el.querySelector('.forge-mark-cell');
  expect(mark?.querySelector('svg.forge-mark')).not.toBeNull();
  expect(
    mark?.querySelector('svg.forge-mark')?.getAttribute('aria-hidden'),
  ).toBe('true');
  expect(mark?.querySelector('.sr-only')?.textContent).toBe('GitHub');
  expect(el.querySelector('.forge-badge')).toBeNull();
});

test('a repository cell for a forge with no vendored drawing keeps its word (#7860)', () => {
  registerForgeCapabilities([
    {
      forge: 'fakeforge',
      capabilities: { badgeTone: 'slate', label: 'Fake', brandMark: 'fake' },
    },
  ]);
  const el = host();
  drawRepo(el, { forge: 'fakeforge', repo: 'demo-owner/demo-repo' }, undefined);

  expect(el.querySelector('svg.forge-mark')).toBeNull();
  expect(el.querySelector('.forge-badge')?.textContent).toContain('Fake');
});

test('a repository cell the list has settled to one forge draws no mark (#7860)', () => {
  const el = host();
  drawRepo(el, repo, undefined, {
    forge: false,
    repo: true,
    logo: true,
  });

  expect(el.querySelector('.forge-mark-cell')).toBeNull();
  expect(el.querySelector('.forge-badge')).toBeNull();
  expect(el.querySelector('.repo-name')?.textContent?.trim()).toBe(repo.repo);
});

test('a title with no version, up to date, draws no release details', () => {
  const el = host();
  drawRelease(el, { title: 'Fix a thing' });

  expect(el.childElementCount).toBe(0);
});

const stacked = {
  number: 839,
  stack: { position: 2, size: 3 },
  stackedOn: { number: 838 },
  stackChildren: [840],
};
const members = [
  { number: 838, title: 'Bottom' },
  { number: 839, title: 'Middle' },
  { number: 840, title: 'Top' },
];

test('draws the stack chip, note and hidden members, text touching', () => {
  const el = host();
  drawStack(el, { item: stacked, listId: 'stack-members-x', members });

  expect([...el.children].map((c) => c.tagName)).toEqual(['BUTTON', 'UL']);
  // No text between the parts, as in the hand-built block.
  expect(el.textContent).toBe(
    'Stack 2 of 3#838 Bottom#839 Middle (this one)#840 Top',
  );
  const items = [...el.querySelectorAll('li')];
  expect(items.map((li) => li.classList.contains('this'))).toEqual([
    false,
    true,
    false,
  ]);
  expect(
    [...items[1].childNodes]
      .filter((n) => n.nodeType !== Node.COMMENT_NODE)
      .map((n) => n.textContent),
  ).toEqual(['#839', ' Middle', ' (this one)']);
  const chip = el.querySelector('button');
  expect(chip?.getAttribute('type')).toBe('button');
  expect(chip?.getAttribute('aria-expanded')).toBe('false');
  expect(chip?.getAttribute('aria-controls')).toBe('stack-members-x');
  const list = el.querySelector('ul');
  expect(list?.id).toBe('stack-members-x');
  expect(list?.hidden).toBe(true);
});

// Two pages of one listing can carry the same pull request twice, and
// stackMembers hands both on.
test('draws every member, one listed twice included', () => {
  const el = host();
  drawStack(el, {
    item: stacked,
    listId: 'l',
    members: [...members, members[0]],
  });

  expect(
    [...el.querySelectorAll('li > .num')].map((n) => n.textContent),
  ).toEqual(['#838', '#839', '#840', '#838']);
});

test('the chip says only its place: no "waits for", no "merges first"', () => {
  const el = host();
  drawStack(el, {
    item: {
      number: 838,
      stack: { position: 1, size: 2 },
      stackChildren: [839],
    },
    listId: 'l',
    members: [],
  });

  expect(el.textContent?.trim()).toBe('Stack 1 of 2');
  expect(el.querySelector('.stack-wait')).toBeNull();
  expect(el.querySelector('.stack-note')).toBeNull();
  const child = host();
  drawStack(child, { item: stacked, listId: 'l', members });
  expect(child.textContent).not.toContain('waits for');
  expect(child.querySelector('.stack-wait')).toBeNull();
});

test('the chip opens the list of members, and closes it again', async () => {
  const el = host();
  drawStack(el, { item: stacked, listId: 'l', members });
  const chip = el.querySelector('button');

  chip?.click();
  await expect.poll(() => el.querySelector('ul')?.hidden).toBe(false);
  expect(chip?.getAttribute('aria-expanded')).toBe('true');
  chip?.click();
  await expect.poll(() => el.querySelector('ul')?.hidden).toBe(true);
  expect(chip?.getAttribute('aria-expanded')).toBe('false');
});

const REPO = 'demo-owner/demo-repo';
const closing = (number: number, over: Partial<ClosingIssue> = {}) => ({
  repo: REPO,
  number,
  url: `https://example.com/issues/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
  state: 'unknown' as const,
  ...over,
});
const pull = (
  number: number,
  over: Partial<LinkedPullRequest> = {},
): LinkedPullRequest => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  ci: 'none',
  checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  pageUrl: `/pull-requests.html?pr=${number}`,
  url: `https://example.com/pull/${number}`,
  ...over,
});
const noCi = () => null;
const pillsIn = (el: HTMLElement) => [
  ...el.querySelectorAll<HTMLButtonElement>('.linked-pr'),
];

test('draws three closing numbers at once with the lead said once', () => {
  const el = host();
  const opened: unknown[] = [];
  const list = [closing(12), closing(13), closing(14)];
  drawPills(el, closingRow('fold', REPO, list), (issue, id) =>
    opened.push([issue.number, id]),
  );

  expect(pillsIn(el).map((p) => p.textContent)).toEqual(['#12', '#13', '#14']);
  expect(
    [...el.querySelectorAll('.linked-pr-lead')].map((l) => l.textContent),
  ).toEqual(['Closes']);
  const [first] = pillsIn(el);
  expect(first.type).toBe('button');
  expect(first.id).toBe(closingPillId('fold', list[0]));
  expect(first.getAttribute('aria-label')).toBe('Closes #12, opens the issue');
  expect(first.title).toBe('');
  expect(el.querySelector('.linked-pr-more')).toBeNull();

  first.click();
  expect(opened).toEqual([[12, first.id]]);
});

test('a fourth number goes behind a +N button that opens the related list', () => {
  const row = closingRow('reveal', REPO, [
    closing(1),
    closing(2),
    closing(3),
    closing(4),
    closing(5),
  ]);
  const el = host();
  const asked: string[] = [];
  drawPills(
    el,
    row,
    () => {},
    (id) => asked.push(id),
  );
  const more = el.querySelector<HTMLButtonElement>('.linked-pr-more');

  expect(pillsIn(el)).toHaveLength(3);
  expect(more?.textContent?.trim()).toBe('+2');
  expect(more?.getAttribute('aria-label')).toBeTruthy();

  more?.click();
  expect(asked).toEqual([more?.id]);
  expect(pillsIn(el)).toHaveLength(3);
});

// The board focuses a pill by id in the turn it draws the row, and its tip
// has to answer that focus.
test('a titled pill has a tip that shows on focus at once and Escape hides', () => {
  const el = host();
  drawPills(
    el,
    closingRow('tip', REPO, [closing(12, { title: 'A title' })]),
    () => {},
  );

  const pill = pillsIn(el)[0];
  const tipHost = pill.parentElement as HTMLElement;
  expect(tipHost.getAttribute('class')).toBe('pill-tip-host ref-host');
  const tip = tipHost.querySelector('[role="tooltip"]');
  expect(tip?.getAttribute('class')).toBe('pill-tip');
  expect(tip?.textContent).toBe('A title\nCloses the issue when it merges');
  expect(pill.getAttribute('aria-describedby')).toBe(tip?.id);

  pill.focus({ focusVisible: true } as FocusOptions);
  expect(tipHost.hasAttribute('data-tip-shown')).toBe(true);

  let reached = false;
  const listener = () => {
    reached = true;
  };
  document.addEventListener('keydown', listener);
  const press = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  });
  pill.dispatchEvent(press);
  document.removeEventListener('keydown', listener);
  expect(tipHost.hasAttribute('data-tip-shown')).toBe(false);
  expect(press.defaultPrevented).toBe(true);
  expect(reached).toBe(false);
});

test('a linked pill says its relation, cuts a long repository alone and carries the badge', async () => {
  const el = host();
  const badge = {
    model: ciPillModel({ cls: 'success', glyph: '', word: 'Passed' }),
  };
  const opened: number[] = [];
  drawPills(
    el,
    linkedRow(
      'issue-a',
      REPO,
      [pull(41, { repo: 'demo-owner/other', draft: true }), pull(42)],
      (pr) =>
        pr.number === 42 ? { badge, label: 'Passed', said: 'Passed' } : null,
    ),
    (pr) => opened.push(pr.number),
  );

  const [cross, withCi] = pillsIn(el);
  expect(cross.getAttribute('class')).toBe('linked-pr draft linked-ref');
  expect(cross.textContent).toBe('demo-owner/other#41 draft');
  expect(cross.querySelector('.linked-pr-relation')).toBeNull();
  const name = cross.querySelector<HTMLElement>(
    '.linked-pr-ref > :first-child',
  );
  expect(name?.getAttribute('class')).toBe('linked-pr-repo');
  expect(name?.title).toBe('demo-owner/other');
  expect(name?.nextElementSibling?.textContent).toBe('#41');

  // The board reads the row in the turn it draws it.
  const drawn = withCi.querySelector<HTMLElement>('.ci-glyph');
  expect(drawn?.classList.contains('success')).toBe(true);
  expect(withCi.getAttribute('class')).toBe('linked-pr linked-ref');
  expect(withCi.textContent).toBe('#42 Passed');
  expect(withCi.getAttribute('aria-label')).toBe(
    'Closed by #42 Passed, pull request, closes this issue',
  );

  drawn?.click();
  expect(opened).toEqual([42]);
  await Promise.all(mounted.splice(0).map((each) => unmount(each)));
  expect(el.childElementCount).toBe(0);
  expect(drawn?.isConnected).toBe(false);
});

// The caller reads the page's live state to build a glyph. A row held still
// must not move with it, and only the board's redraw may replace a glyph.
test('a drawn glyph stays until the row is drawn again', () => {
  const el = host();
  const live = new SvelteMap([['state', 'Running']]);
  const renderCi = () => {
    const word = live.get('state') ?? '';
    const model = ciPillModel({ cls: 'none', glyph: '', word });
    return { badge: { model }, label: word, said: word };
  };
  drawPills(
    el,
    linkedRow('issue-live', REPO, [pull(1), pull(2), pull(3)], renderCi),
    () => {},
  );
  const glyphs = () => [...el.querySelectorAll('.ci-glyph')];
  const drawn = glyphs();
  expect(drawn).toHaveLength(3);

  live.set('state', 'Failed');
  flushSync();
  expect(glyphs()).toHaveLength(3);
  glyphs().forEach((g, i) => {
    expect(g).toBe(drawn[i]);
  });
  expect(glyphs().map((g) => g.textContent?.trim())).toEqual([
    'Running',
    'Running',
    'Running',
  ]);
});

// The forge's list can name one pull request twice, and an entry can miss the
// fields its type promises.
test('draws a repeated and a bare entry', () => {
  const el = host();
  const bare = { forge: 'github', repo: REPO, number: 5 } as LinkedPullRequest;
  drawPills(
    el,
    linkedRow('issue-b', REPO, [pull(4), pull(4), bare, bare], noCi, 'refs'),
    () => {},
    () => {},
  );

  expect(pillsIn(el).map((p) => p.textContent)).toEqual(['#4', '#4', '#5']);
  expect(el.querySelector('.linked-pr-more')?.textContent?.trim()).toBe('+1');
});

const talk = {
  reviewComments: 2,
  conversationComments: 1,
  unresolvedThreads: 1,
  lastCommentAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
};

function drawReview(
  item: ComponentProps<typeof ReviewPill>['item'],
  onOpen: (triggerId: string) => void = () => {},
) {
  const el = host();
  part(
    mount(ReviewPill, {
      target: el,
      props: { item, triggerId: 'review-pill-a', onOpen },
    }),
  );
  return { el, pill: el.querySelector('button') as HTMLButtonElement };
}

// #8473: in the title cell the pill can sit at either edge of a phone, so the
// tip is nudged back on screen rather than anchored to one side.
test.each(['left', 'right'])(
  'the tip of a pill at the %s edge of a phone stays on screen',
  async (side) => {
    await page.viewport(390, 844);
    const { el, pill } = drawReview(talk);
    el.style.cssText = `position: fixed; top: 100px; ${side}: 8px`;
    await userEvent.tab();
    expect(document.activeElement).toBe(pill);
    const tip = el.querySelector('[role="tooltip"]') as HTMLElement;
    const box = tip.getBoundingClientRect();

    expect(box.width).toBeGreaterThan(0);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(390);
  },
);

test('draws the comment pill with its words, count and tip', () => {
  const opened: string[] = [];
  const { el, pill } = drawReview(talk, (id) => opened.push(id));

  expect(el.childElementCount).toBe(1);
  const tipHost = el.firstElementChild as HTMLElement;
  expect(tipHost.getAttribute('class')).toBe('pill-tip-host');
  expect([...tipHost.childNodes]).toEqual([pill, tipHost.lastElementChild]);
  const tip = tipHost.lastElementChild as HTMLElement;

  expect(pill.getAttribute('type')).toBe('button');
  expect(pill.getAttribute('class')).toBe('review-pill open');
  expect(pill.id).toBe('review-pill-a');
  const said = '3 comments, 1 open thread. Last comment 2 hours ago.';
  expect(pill.title).toBe(said);
  expect(tip.getAttribute('class')).toBe('pill-tip');
  expect(tip.getAttribute('role')).toBe('tooltip');
  expect(tip.textContent).toBe(said);
  expect(pill.getAttribute('aria-describedby')).toBe(tip.id);

  const parts = [...pill.children];
  expect(parts.map((part) => part.getAttribute('class'))).toEqual([
    null,
    'dot',
    'review-pill-text',
    'sr-only',
  ]);
  expect(parts[0].tagName).toBe('svg');
  expect(parts[0].getAttribute('aria-hidden')).toBe('true');
  expect(parts[2].getAttribute('aria-hidden')).toBe('true');
  // The open count alone: the total is in the name and the dialog (#5892).
  expect(parts[2].textContent).toBe('1 open');
  expect(parts[3].textContent).toBe('3 comments, 1 unresolved thread');
  // No text between the parts, which would join the pill's own words.
  expect(pill.textContent).toBe('1 open3 comments, 1 unresolved thread');

  pill.click();
  expect(opened).toEqual(['review-pill-a']);
});

test('a comment pill with no open thread is quiet, in the singular', () => {
  const { pill } = drawReview({ reviewComments: 1, unresolvedThreads: null });

  expect(pill.getAttribute('class')).toBe('review-pill');
  expect(pill.querySelector('.dot')).toBeNull();
  expect(pill.title).toBe('1 review comment.');
  expect(pill.querySelector('.review-pill-text')?.textContent).toBe('1');
  expect(pill.querySelector('.sr-only')?.textContent).toBe('1 review comment');
});

// The board focuses a pill by id in the turn it draws the row.
test('the comment pill tip shows on focus at once and Escape hides it', () => {
  const { pill } = drawReview(talk);
  const tipHost = pill.parentElement as HTMLElement;

  pill.focus({ focusVisible: true } as FocusOptions);
  expect(tipHost.hasAttribute('data-tip-shown')).toBe(true);

  let reached = false;
  const listener = () => {
    reached = true;
  };
  document.addEventListener('keydown', listener);
  const press = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  });
  pill.dispatchEvent(press);
  document.removeEventListener('keydown', listener);
  expect(tipHost.hasAttribute('data-tip-shown')).toBe(false);
  expect(press.defaultPrevented).toBe(true);
  expect(reached).toBe(false);

  pill.blur();
  pill.focus({ focusVisible: true } as FocusOptions);
  expect(tipHost.hasAttribute('data-tip-shown')).toBe(true);
  pill.blur();
  expect(tipHost.hasAttribute('data-tip-shown')).toBe(false);
});

test('the comment pill brings its own look', () => {
  const { el, pill } = drawReview(talk);
  const style = getComputedStyle(pill);

  // inline-flex, blockified as an item of the tip's host.
  expect(style.display).toBe('flex');
  expect(style.columnGap).toBe('6px');
  expect(style.cursor).toBe('pointer');
  // An outline when threads are open, a transparent one of the same width
  // when not, so the state moves nothing; no fill either way (#5892).
  expect(style.borderTopWidth).toBe('1px');
  expect(style.borderTopColor).not.toBe('rgba(0, 0, 0, 0)');
  expect(style.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(style.position).toBe('relative');
  expect(pill.getBoundingClientRect().height).toBe(28);
  // The filter pills' size (#8254).
  expect(style.fontSize).toBe('13px');
  expect(getComputedStyle(el.querySelector('.dot') as Element).width).toBe(
    '8px',
  );

  const quiet = drawReview({ reviewComments: 4, unresolvedThreads: null }).pill;
  const calm = getComputedStyle(quiet);
  expect(calm.borderTopColor).toBe('rgba(0, 0, 0, 0)');
  expect(calm.backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(quiet.getBoundingClientRect().height).toBe(28);
});

const merge = {
  status: 'conflicting',
  ci: 'success',
  conflict: {},
  earlier: '',
};

const dot = '<span class="dot"></span>';

// Svelte leaves comments and empty text nodes as anchors. Neither draws.
const drawnMerge = (facts: Parameters<typeof parts.drawMerge>[1]) => {
  const el = host();
  parts.drawMerge(el, facts);
  return el.innerHTML.replace(/<!--.*?-->/g, '');
};

test('draws the merge pill at once, its nodes touching', () => {
  expect(drawnMerge(merge)).toBe(
    `<span class="merge-pill conflicting">${dot}<span class="merge-label">Conflict</span></span>`,
  );
  expect(drawnMerge({ ...merge, status: 'checking' })).toBe(
    `<span class="merge-pill checking">${dot}<span class="merge-label">Checking for conflicts</span></span>`,
  );
  expect(drawnMerge({ ...merge, status: 'blocked' })).toBe(
    `<span class="merge-pill blocked">${dot}<span class="merge-label">Blocked</span></span>`,
  );
});

test('draws no merge state where there is nothing to say', () => {
  for (const facts of [
    { status: 'mergeable' },
    { status: 'unknown' },
    { status: 'blocked', ci: 'pending' },
    { status: 'blocked', ci: 'failure' },
    { status: 'checking', lineSaysChecking: true },
    { blockSaysConflict: true },
  ]) {
    expect(drawnMerge({ ...merge, ...facts }), JSON.stringify(facts)).toBe('');
  }
});

test('names where the conflict is, three files and a count', () => {
  const conflict = { files: ['a', 'b', 'c', 'd', 'e'] };
  const where = '<span class="merge-where">In a, b, c and 2 more</span>';

  expect(drawnMerge({ ...merge, conflict })).toBe(
    `<span class="merge-state"><span class="merge-pill conflicting">${dot}<span class="merge-label">Conflict</span></span>${where}</span>`,
  );
  // The block already says the conflict, so only the files stay.
  expect(drawnMerge({ ...merge, conflict, blockSaysConflict: true })).toBe(
    where,
  );
});

test('prints why a conflict is not confirmed, and claims nothing', () => {
  const conflict = { confirmed: false, reason: 'Why.', reasonId: 'why-7' };

  expect(drawnMerge({ ...merge, conflict, earlier: 'Earlier.' })).toBe(
    `<span class="merge-state"><span class="merge-pill unconfirmed">${dot}<span class="merge-label">Conflict not confirmed</span></span><span class="merge-where" id="why-7">Why.</span></span>`,
  );
});

test('marks a pill that is an earlier answer, for eyes and ears', () => {
  expect(drawnMerge({ ...merge, earlier: 'Earlier.' })).toBe(
    `<span class="merge-pill conflicting" data-claim="carried_over" title="Earlier.">${dot}<span class="merge-label">Conflict</span><span class="sr-only"> Earlier.</span></span>`,
  );
});

test('the merge pill brings its own look, and goes with its row', () => {
  const el = host();
  parts.drawMerge(el, merge);
  const pill = el.querySelector('.merge-pill') as HTMLElement;

  expect(getComputedStyle(pill).borderRadius).toBe('999px');
  expect(getComputedStyle(pill.firstElementChild as Element).width).toBe('7px');

  el.remove();
  parts.prune();
  expect(el.querySelector('.merge-pill')).toBeNull();
});

const icon = (shapes: string) =>
  `<svg viewBox="0 0 16 16" class="attr-icon" aria-hidden="true" focusable="false">${shapes}</svg>`;

const drawnChips = (chips: Parameters<typeof parts.drawChips>[1]) => {
  const el = host();
  parts.drawChips(el, chips);
  return el.innerHTML.replace(/<!--.*?-->/g, '');
};

test('draws each attribute chip at once, its icon and word touching', () => {
  expect(
    drawnChips([
      { name: 'draft', icon: 'draft', label: 'Draft' },
      { name: 'mono', label: 'v1.2.0' },
      { label: 'Closed' },
    ]),
  ).toBe(
    `<span class="attr-chip draft">${icon('<path d="M3 13l.7-3L11 2.7 13.3 5 6 12.3z"></path>')}Draft</span>` +
      '<span class="attr-chip mono">v1.2.0</span>' +
      '<span class="attr-chip">Closed</span>',
  );
});

test('every icon name draws its own shapes, as SVG elements', () => {
  const el = host();
  const names = [
    'auto-merge',
    'draft',
    'bot',
    'behind',
    'auto-update',
  ] as const;
  parts.drawChips(
    el,
    names.map((name) => ({ name, icon: name, label: name })),
  );
  const shapes = [...el.querySelectorAll('svg.attr-icon')].map((svg) =>
    [...svg.children].map((c) => c.localName),
  );
  expect(shapes).toEqual([
    ['circle', 'circle', 'circle', 'path'],
    ['path'],
    ['rect', 'path'],
    ['path'],
    ['path'],
  ]);
  for (const shape of el.querySelectorAll('svg.attr-icon *'))
    expect(shape.namespaceURI).toBe('http://www.w3.org/2000/svg');
});

test('draws the holder note, then the earlier answer after it', () => {
  const el = host();
  parts.drawChips(el, [
    {
      name: 'auto-merge',
      label: 'Auto-merge on',
      note: 'Managed by Forge Dashboard',
      earlier: 'Earlier.',
    },
  ]);

  expect(el.innerHTML.replace(/<!--.*?-->/g, '')).toBe(
    '<span class="attr-chip auto-merge" data-claim="carried_over" title="Earlier.">' +
      'Auto-merge on<span class="pill-note">Managed by Forge Dashboard</span>' +
      '<span class="sr-only"> Earlier.</span></span>',
  );
});

test('a chip with no earlier answer has no claim, title or hidden words', () => {
  expect(drawnChips([{ name: 'bot', label: 'Bot', earlier: '' }])).toBe(
    '<span class="attr-chip bot">Bot</span>',
  );
});

test('draws the earlier data marker with its sentence and its id', () => {
  expect(
    drawnChips([
      {
        name: 'earlier-data',
        label: 'Earlier data',
        stale: { forge: 'github', message: 'Read before.', id: 'why-1' },
      },
    ]),
  ).toBe(
    '<span class="attr-chip earlier-data" data-forge="github" title="Read before.">' +
      'Earlier data <span class="sr-only" id="why-1">Read before.</span></span>',
  );
});

test('draws nothing for no chips, so an empty cluster stays empty', () => {
  const el = host();
  parts.drawChips(el, []);
  expect(el.hasChildNodes()).toBe(false);
});

test('the chips bring their own look, and go with their row', () => {
  const el = host();
  el.className = 'attr-cluster';
  parts.drawChips(el, [{ name: 'behind', icon: 'behind', label: 'Out' }]);
  const chip = el.querySelector('.attr-chip') as HTMLElement;

  expect(getComputedStyle(el).display).toBe('flex');
  expect(getComputedStyle(chip).fontWeight).toBe('700');
  expect(
    getComputedStyle(chip.querySelector('.attr-icon') as Element).width,
  ).toBe('13px');

  el.remove();
  parts.prune();
  expect(el.querySelector('.attr-chip')).toBeNull();
});

// A field the filters have settled is left off the row (#5857).
test('a settled author leaves the name out and the date in place', () => {
  const el = host();
  drawTimes(el, { author: false });

  expect(el.querySelector('.author-name, .author-link')).toBeNull();
  const author = el.querySelector('.author') as HTMLElement;
  expect(author.textContent).toBe('');
  expect(author.classList.contains('has-avatar')).toBe(false);
  expect(el.querySelector('.activity-when')?.textContent).toContain(
    'updated at 02',
  );
});

test('a settled forge and repo leave the repository cell empty', () => {
  const el = host();
  drawRepo(el, repo, logoUrl, { forge: false, repo: false, logo: false });

  const cell = el.querySelector('.repo') as HTMLElement;
  expect(cell).not.toBeNull();
  expect(cell.children).toHaveLength(0);
  expect(el.querySelector('.forge-badge, .repo-logo, .repo-name')).toBeNull();
});

test('a settled forge alone leaves the logo and name', () => {
  const el = host();
  drawRepo(el, repo, logoUrl, { forge: false, repo: true, logo: true });

  expect(el.querySelector('.forge-badge')).toBeNull();
  expect(el.querySelector('.repo-name')?.textContent).toBe(repo.repo);
});

test('a settled repo alone leaves the forge mark', () => {
  const el = host();
  drawRepo(el, repo, logoUrl, { forge: true, repo: false, logo: false });

  expect(el.querySelector('.forge-mark-cell svg')).not.toBeNull();
  expect(el.querySelector('.repo-name, .repo-logo')).toBeNull();
});

// The name is left off when one repo is picked; the logo stays on the row.
test('a settled repo name keeps the logo when the row asks for it', () => {
  const el = host();
  // Its own address: a load that failed in an earlier test is not asked for again.
  drawRepo(el, repo, `${logoUrl}/kept`, {
    forge: false,
    repo: false,
    logo: true,
  });

  expect(el.querySelector('.repo > img.repo-logo')).not.toBeNull();
  expect(el.querySelector('.repo-name')).toBeNull();
});

test('an issue row says its relation once and draws the pipeline as a glyph with hidden words', async () => {
  const el = host();
  const badge = {
    model: ciPillModel({ cls: 'failure', glyph: 'failure', word: 'Failed' }),
  };
  drawPills(
    el,
    linkedRow(
      'issue-g',
      REPO,
      [pull(23), pull(27)],
      (pr) =>
        pr.number === 27 ? { badge, label: 'Failed', said: 'Failed' } : null,
      'closes',
    ),
    () => {},
  );

  expect(el.querySelectorAll('.linked-pr-lead')).toHaveLength(1);
  expect(el.querySelector('.linked-pr-lead')?.textContent).toBe('Closed by');
  const [first, second] = pillsIn(el);
  expect(first.textContent).toBe('#23');
  expect(second.querySelector('.ci-pill')).toBeNull();
  const glyph = second.querySelector('.ci-glyph');
  expect(glyph?.classList.contains('failure')).toBe(true);
  expect(glyph?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  expect(glyph?.querySelector('.sr-only')?.textContent).toBe('Failed');
  expect(second.getAttribute('aria-label')).toBe(
    'Closed by #27 Failed, pull request, closes this issue',
  );
  await Promise.all(mounted.splice(0).map((each) => unmount(each)));
});

// The pipeline of a pull request that fixes an issue, as the issue row draws it:
// the pull request row's own state mapped to a glyph and its hidden words.
const linkedCiOf = createRowChips({
  pipelineLive: () => null,
  rowFolds: () => new Map(),
  idScope: () => '',
  stateClaim: () => rowClaim({ kind: 'state', lock: null }),
  openPipelineDialog: () => {},
  proactiveActionLockReason: () => null,
  isSettled: () => false,
  rowUpdateBranchOffer: () => null,
  mergeBusy: () => false,
  fixRequested: () => false,
  updateRequested: () => false,
  queuedLive: () => null,
  checkingLineShown: () => false,
  forges: () => [],
  ciWaitIsStale: () => false,
  armedSaysCiWait: () => false,
  mergeWaitOf: () => null,
  statusAreaId: (item) => `status-${item.number}`,
}).linkedCi;

const issueRowOf = (...list: LinkedPullRequest[]) => {
  const el = host();
  drawPills(
    el,
    linkedRow('issue-ci', REPO, list, linkedCiOf, 'closes'),
    () => {},
  );
  return el;
};

test('an issue row draws a running pipeline as a glyph with its words, not the count and fill', () => {
  const el = issueRowOf(
    pull(12, {
      ci: 'pending',
      checks: { passed: 12, running: 2, waiting: 30, failed: 0 },
    }),
  );

  const glyph = el.querySelector<HTMLElement>('.linked-pr .ci-glyph');
  expect(glyph).not.toBeNull();
  expect(glyph?.classList.contains('pending')).toBe(true);
  expect(glyph?.getBoundingClientRect().width).toBeGreaterThan(0);
  expect(glyph?.querySelector('.sr-only')?.textContent).toBe('Running');
  expect(
    linkedCiOf(
      pull(12, {
        ci: 'pending',
        checks: { passed: 12, running: 2, waiting: 30, failed: 0 },
      }),
    )?.count,
  ).toBe('12/44');
  expect(el.querySelectorAll('.ci-pill, .ci-fill, .ci-count')).toHaveLength(0);
  expect(el.querySelector('.linked-pr-lead')?.textContent).toBe('Closed by');
});

test('an issue row says a settled pipeline in its own word and class', () => {
  const el = issueRowOf(
    pull(14, {
      ci: 'success',
      checks: { passed: 4, running: 0, waiting: 0, failed: 0 },
    }),
    pull(15, {
      ci: 'failure',
      checks: { passed: 3, running: 0, waiting: 0, failed: 1 },
    }),
  );

  const [passed, failed] = [...el.querySelectorAll<HTMLElement>('.ci-glyph')];
  expect(passed.querySelector('.sr-only')?.textContent).toBe('Passed');
  expect(passed.classList.contains('success')).toBe(true);
  expect(failed.querySelector('.sr-only')?.textContent).toBe('Failed');
  expect(failed.classList.contains('failure')).toBe(true);
});

test('an issue row draws no glyph for a pull request with no checks', () => {
  const el = issueRowOf(pull(13, { ci: 'none' }));

  expect(el.querySelector('.ci-glyph')).toBeNull();
  expect(el.querySelector('.linked-pr')?.textContent).toBe('#13');
});
