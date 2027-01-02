import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { pullRequestDetailsBody } from '../../../../tests/details-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { detailsCache } from '../data/details-cache';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The Issues page shows the pull requests that only reference an issue as
// refs pills beside the closing ones. Both pages filter on one refs relation
// that covers a close as well as a plain ref; there is no separate closing
// filter. The real Dashboard is mounted over a stubbed API, with the app's
// styles. Moved from tests/refs-issues-filter.spec.ts (#5931), which keeps what
// needs the server's saved filters, a reload or a second page.
// https://github.com/alrayyes/forge-dashboard/issues/3612
// https://github.com/alrayyes/forge-dashboard/issues/3655
// https://github.com/alrayyes/forge-dashboard/issues/3657

const table = generated as { forges: Record<string, object> };

const REPO = 'acme/app';
const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const issueLink = (number: number, relation: 'closes' | 'refs') => ({
  repo: REPO,
  number,
  relation,
  tracked: true,
  url: `https://example.com/i/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
});

const prLink = (number: number, draft = false) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci: 'success',
  checks: { passed: 1, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  runAwaitingApproval: 'not_waiting',
});

function pr(
  number: number,
  title: string,
  closesIssues: unknown[] = [],
  refsIssues: unknown[] = [],
) {
  return {
    forge: 'github',
    repo: REPO,
    number,
    title,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: ago(60),
    updatedAt: ago(100 - number),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    closesIssues,
    refsIssues,
    shippedIn: [],
    mentionsIssues: [],
  };
}

function issue(
  number: number,
  title: string,
  linked: unknown[] = [],
  referenced: unknown[] = [],
) {
  return {
    forge: 'github',
    repo: REPO,
    number,
    title,
    url: `https://example.com/issues/${number}`,
    author: 'alrayyes',
    labels: [],
    createdAt: ago(number),
    updatedAt: ago(number),
    linkedPullRequests: linked,
    referencedByPullRequests: referenced,
    shippedIn: [],
    mentionedByPullRequests: [],
  };
}

// Issue 21 has a closing pull request, 22 a referencing one, 23 both, 24 none.
const ISSUES = [
  issue(21, 'Has a fix coming', [prLink(1)]),
  issue(22, 'Only mentioned by work', [], [prLink(2)]),
  issue(23, 'Fixed and referenced', [prLink(1)], [prLink(2), prLink(3)]),
  issue(24, 'Nobody on it'),
  issue(25, 'Draft fix and a reference', [prLink(5, true)], [prLink(2)]),
];
// Pull request 1 closes, 2 references, 3 references and closes, 4 neither.
const PRS = [
  pr(1, 'Fixes a bug', [issueLink(21, 'closes')]),
  pr(2, 'Part of a larger change', [], [issueLink(22, 'refs')]),
  pr(
    3,
    'Fixes one and touches another',
    [issueLink(23, 'closes')],
    [issueLink(22, 'refs')],
  ),
  pr(4, 'Standalone change'),
];

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const details = pullRequestDetailsBody({
  description: {
    text: 'The **pull request** text.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: noReactions,
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  releaseNotes: null,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const realFetch = window.fetch;
let realAddress = '';
let unstubbed: string[] = [];
let answer: unknown = {};
let filterState: unknown = {};
// The bodies the page sent to save its filters, oldest first.
let saved: Record<'pr' | 'issue', Record<string, unknown>>[] = [];

function forgetState() {
  sessionStorage.clear();
  localStorage.removeItem('forge-board-filters');
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

const scheme = (value: 'light' | 'dark') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });

beforeEach(async () => {
  realAddress = window.location.href;
  detailsCache.clear();
  forgetState();
  teachShippedForges();
  filterState = {};
  saved = [];
  await scheme('light');
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    const method = init?.method ?? 'GET';
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/pull-requests/details')
      return Promise.resolve(json(details));
    // The issue pop-up draws its related items from the row it was opened on.
    if (path === '/api/v1/issues/details')
      return Promise.resolve(json({ error: 'stand-in' }, 404));
    if (path === '/api/v1/settings/filter-state') {
      if (method === 'GET') return Promise.resolve(json(filterState));
      saved.push(JSON.parse(String(init?.body)));
      return Promise.resolve(json({}));
    }
    unstubbed.push(`${method} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(async () => {
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  forgetState();
  history.replaceState(history.state, '', realAddress);
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const all = (selector: string, root: ParentNode = document) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
const one = (selector: string, root: ParentNode = document) =>
  root.querySelector<HTMLElement>(selector) as HTMLElement;
const words = (el: Element) =>
  (el.textContent ?? '').replace(/\s+/g, ' ').trim();
// What Playwright calls visible: it has a box and isn't `visibility: hidden`.
const visible = (el: Element | null) => {
  if (!el) return false;
  const box = el.getBoundingClientRect();
  return (
    box.width > 0 &&
    box.height > 0 &&
    el.checkVisibility({ visibilityProperty: true })
  );
};

const rowOf = (title: string) =>
  all('#issue-rows .row').find((row) =>
    row.textContent?.includes(title),
  ) as HTMLElement;
const pillsIn = (title: string, selector: string) =>
  rowOf(title) ? all(selector, rowOf(title)) : [];
const refPills = (title: string) => pillsIn(title, '.refs-pill');
const closePills = (title: string) =>
  pillsIn(title, '.linked-pr:not(.refs-pill)');

// What a pill is drawn with.
const lookOf = (el: Element) => {
  const s = getComputedStyle(el);
  return {
    background: s.backgroundColor,
    border: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`,
    fontStyle: s.fontStyle,
    color: s.color,
  };
};

type Choice = 'any' | 'yes' | 'closes' | 'refs' | 'no';
const bar = () => one('.filter-bar > .refs-group');
const choice = (value: Choice) =>
  one(`.filter-bar > .refs-group [data-ref="${value}"]`);
const sheetChoice = (value: Choice) =>
  one(`dialog#filter-sheet .refs-group [data-ref="${value}"]`);
const prTitles = () => all('#pr-rows > .row .title-text');
const issueTitles = () => all('#issue-rows > .row .title-text');
const rowsText = (id: 'pr-rows' | 'issue-rows') => words(one(`#${id}`));
const button = (name: string | RegExp) => page.getByRole('button', { name });

// The shared 32px pill with its 44px target around it (#1753, #5870): who owns
// a point 5px and 7.5px above and below it.
function hitAreaAround(pill: HTMLElement) {
  pill.scrollIntoView({ block: 'center' });
  const r = pill.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const owns = (y: number) => {
    const e = document.elementFromPoint(x, y);
    return e === pill || pill.contains(e);
  };
  return [
    owns(r.top - 5),
    owns(r.bottom + 5),
    owns(r.top - 7.5),
    owns(r.bottom + 7.5),
  ];
}
const PILL_HIT_AREA = [true, true, false, false];

const AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const AA22 = [...AA, 'wcag22aa'];
async function axeViolations(tags: string[]) {
  const result = await axe.run(document.body, { runOnly: tags });
  return result.violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}

async function open(
  view: 'pulls' | 'issues',
  {
    issues = ISSUES,
    width = 1280,
  }: { issues?: unknown[]; width?: number } = {},
) {
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: PRS,
    issues,
    repos: [],
    hiddenDrafts: 0,
  });
  await page.viewport(width, 800);
  history.replaceState(
    history.state,
    '',
    view === 'pulls' ? '/pull-requests.html' : '/issues.html',
  );
  const screen = await render(Dashboard, { view });
  await expect.poll(() => visible(one('.row'))).toBe(true);
  return screen;
}

test('the refs pill sits beside the closing pill, each says its relation and is named for a screen reader', async () => {
  await open('issues');

  await expect
    .poll(() => closePills('Fixed and referenced').map(words))
    .toEqual([expect.stringMatching(/^#1/)]);
  await expect
    .poll(() => refPills('Fixed and referenced').map(words))
    .toEqual([expect.stringMatching(/^#2/), expect.stringMatching(/^#3/)]);
  await expect
    .element(refPills('Fixed and referenced')[0])
    .toHaveAccessibleName(
      /^Refs #2.*, pull request, references, does not close this issue$/,
    );
  await expect
    .element(closePills('Fixed and referenced')[0])
    .toHaveAccessibleName(/^Closed by #1.*, pull request, closes this issue$/);
  expect(refPills('Nobody on it')).toHaveLength(0);
  expect(refPills('Has a fix coming')).toHaveLength(0);
  // Drawn like the closing pill: the word carries the difference.
  await expect
    .poll(() => lookOf(refPills('Only mentioned by work')[0]))
    .toEqual(lookOf(closePills('Has a fix coming')[0]));
});

test('a draft reference keeps the dashed draft border', async () => {
  await open('issues', {
    issues: [issue(31, 'Draft reference', [prLink(1)], [prLink(5, true)])],
  });

  await expect
    .poll(() => refPills('Draft reference').map(words))
    .toEqual([expect.stringMatching(/^#5 draft/)]);
  const draft = refPills('Draft reference')[0];
  const lead = all('.linked-pr-lead', rowOf('Draft reference'));
  expect(lead.map(words)).toEqual(['Closed by', 'Refs']);
  expect(getComputedStyle(lead[0]).fontWeight).toBe('700');
  expect(getComputedStyle(draft).borderTopStyle).toBe('dashed');
  expect(
    getComputedStyle(closePills('Draft reference')[0]).borderTopStyle,
  ).toBe('solid');
});

for (const width of [1280, 390])
  for (const theme of ['light', 'dark'] as const)
    test(`a long refs pill stays inside its row and readable at ${width}px in ${theme}`, async () => {
      await scheme(theme);
      expect(matchMedia(`(prefers-color-scheme: ${theme})`).matches).toBe(true);
      // The longest a pill gets: another repository, a draft, and a
      // pipeline with a count in every state.
      const far = (number: number) => ({
        ...prLink(number, true),
        repo: 'acme/a-very-long-repository-name-that-cannot-fit-a-phone-row',
        ci: 'pending',
        checks: { passed: 128, running: 64, waiting: 32, failed: 16 },
      });
      await open('issues', {
        width,
        issues: [
          issue(32, 'Long reference', [far(4243)], [far(4242), prLink(2)]),
        ],
      });
      await expect
        .poll(() => refPills('Long reference').length, { timeout: 5000 })
        .toBe(2);
      const row = rowOf('Long reference');
      await expect
        .poll(() => all('.linked-pr', row).map(words))
        .toEqual([
          expect.stringMatching(
            /^acme\/a-very-long-repository-name.*#4243 draft Running$/,
          ),
          expect.stringMatching(
            /^acme\/a-very-long-repository-name.*#4242 draft Running$/,
          ),
          expect.stringMatching(/^#2 Passed$/),
        ]);
      await document.fonts.ready;

      const box = row.getBoundingClientRect();
      expect(
        all('.linked-pr', row).map((pill) => {
          const own = pill.getBoundingClientRect();
          return own.left >= box.left && own.right <= box.right;
        }),
      ).toEqual([true, true, true]);
      // axe's color-contrast rule is WCAG 1.4.3's 4.5:1 for text this size.
      const results = await axe.run(
        { include: ['#issue-rows .linked-pr'] },
        {
          runOnly: {
            type: 'rule',
            values: ['color-contrast', 'label-content-name-mismatch'],
          },
        },
      );
      expect(results.violations).toEqual([]);
      // axe can't resolve the ground of a word sitting on a pill's fill (the
      // fill overlaps it) and files it as incomplete. ci-pill-contrast.test.ts
      // holds each state's ink on its fill to 4.5:1; anything else still fails.
      const unresolved = results.incomplete.flatMap((rule) =>
        rule.nodes.filter(
          (node) => !node.target.join(' ').includes('.filled > .ci-track'),
        ),
      );
      expect(unresolved).toEqual([]);
    });

test('keeps the fourth reference behind a +N, worded for references', async () => {
  await open('issues', {
    issues: [
      issue(
        30,
        'Many references',
        [],
        [prLink(2), prLink(3), prLink(4), prLink(5)],
      ),
    ],
  });

  await expect.poll(() => refPills('Many references').length).toBe(3);
  const more = page
    .elementLocator(rowOf('Many references'))
    .getByRole('button', { name: /^1 more/ });
  await expect.element(more).toHaveTextContent('+1');
});

test('a refs pill says in its name that it does not close the issue', async () => {
  await open('issues');
  await expect.poll(() => refPills('Fixed and referenced').length).toBe(2);

  await expect
    .element(refPills('Fixed and referenced')[0])
    .toHaveAccessibleName(/does not close/);
  await expect
    .element(closePills('Fixed and referenced')[0])
    .toHaveAccessibleName(/, closes this issue$/);
});

test('a refs pill shows its explanation on keyboard focus, and Escape dismisses it', async () => {
  await open('issues');
  await expect.poll(() => refPills('Fixed and referenced').length).toBe(2);
  const pill = refPills('Fixed and referenced')[0];
  const tip = () => {
    let next = pill.nextElementSibling;
    while (next && next.getAttribute('role') !== 'tooltip')
      next = next.nextElementSibling;
    return next;
  };
  const sentence = 'References this issue, does not close it';
  expect(visible(tip())).toBe(false);
  const where = () => pill.getBoundingClientRect().toJSON();
  const before = where();

  pill.focus();
  await userEvent.tab({ shift: true });
  await userEvent.tab();
  expect(document.activeElement).toBe(pill);
  await expect.poll(() => visible(tip())).toBe(true);
  expect(words(tip() as Element)).toBe(sentence);
  expect(pill.getAttribute('aria-describedby')).toBe(tip()?.id ?? 'missing');
  await expect.element(pill).toHaveAccessibleDescription(sentence);
  // The pill itself doesn't move or grow when the tip shows.
  expect(where()).toEqual(before);
  expect(await axeViolations(AA)).toEqual([]);

  await userEvent.keyboard('{Escape}');
  await expect.poll(() => visible(tip())).toBe(false);
  expect(document.activeElement).toBe(pill);

  // Leaving and coming back shows it again.
  await userEvent.tab({ shift: true });
  await userEvent.tab();
  expect(document.activeElement).toBe(pill);
  await expect.poll(() => visible(tip())).toBe(true);
});

test('the refs pill is in the issue pop-up under Referenced by, with no axe violations', async () => {
  await open('issues');
  await expect.poll(() => rowOf('Fixed and referenced')).toBeTruthy();
  await page
    .elementLocator(rowOf('Fixed and referenced'))
    .getByRole('button', { name: /Fixed and referenced/ })
    .first()
    .click();

  const popup = page.getByRole('dialog', { name: /^Issue details/ });
  await expect.element(popup).toBeVisible();
  await expect
    .poll(() => all('.related-label', popup.element()).map(words).join(' '))
    .toContain('Referenced by');
  await expect.poll(() => all('.refs-pill', popup.element()).length).toBe(2);
  expect(all('.related-hint', popup.element())).toHaveLength(0);
  expect(await axeViolations(AA)).toEqual([]);
});

test('a refs pill opens the pull request dialog in place and returns focus on Escape', async () => {
  await open('issues');
  await expect.poll(() => refPills('Only mentioned by work').length).toBe(1);
  const pill = refPills('Only mentioned by work')[0];

  pill.focus();
  await userEvent.keyboard('{Enter}');

  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect.element(dialog).toBeVisible();
  expect(window.location.pathname).toBe('/issues.html');

  await userEvent.keyboard('{Escape}');

  await expect.poll(() => visible(dialog.query())).toBe(false);
  await expect.poll(() => document.activeElement).toBe(pill);
});

for (const theme of ['light', 'dark'] as const)
  test(`a refs pill has a 44 px hit area on a phone, no sideways scroll and no axe violations in ${theme}`, async () => {
    await scheme(theme);
    await open('issues', { width: 390 });
    await expect.poll(() => refPills('Fixed and referenced').length).toBe(2);
    const pill = refPills('Fixed and referenced')[0];
    expect(visible(pill)).toBe(true);

    // Retries until the pseudo-element has a laid-out size of 44px or more.
    await expect
      .poll(() => {
        const after = getComputedStyle(pill, '::after');
        return Math.min(
          Number.parseFloat(after.width) || 0,
          Number.parseFloat(after.height) || 0,
        );
      })
      .toBeGreaterThanOrEqual(44);
    expect(
      document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
      'scrolls sideways',
    ).toBe(false);
    expect(await axeViolations(AA22)).toEqual([]);
  });

test('References an issue and References no issue split the list', async () => {
  await open('pulls');
  await expect.poll(() => prTitles().length).toBe(4);

  await userEvent.click(choice('yes'));
  await expect.poll(() => prTitles().length).toBe(3);
  expect(rowsText('pr-rows')).toContain('Fixes a bug');
  expect(rowsText('pr-rows')).toContain('Part of a larger');
  expect(rowsText('pr-rows')).not.toContain('Standalone change');
  expect(choice('yes').getAttribute('aria-checked')).toBe('true');

  await userEvent.click(choice('no'));
  await expect.poll(() => prTitles().length).toBe(1);
  expect(rowsText('pr-rows')).toContain('Standalone change');

  await userEvent.click(choice('any'));
  await expect.poll(() => prTitles().length).toBe(4);
});

const OLD_CHOICE = {
  shared: {},
  pr: { closes: 'yes' },
  issue: { closedBy: 'no' },
  view: {},
};

test('offers no separate closing filter, and ignores an old saved closing choice', async () => {
  filterState = OLD_CHOICE;
  await open('pulls');

  await expect.poll(() => prTitles().length).toBe(4);
  expect(all('.link-group')).toHaveLength(0);
  expect(page.getByText('Closing issue').elements()).toHaveLength(0);
  expect(button(/^Remove filter/).elements()).toHaveLength(0);
  expect(words(one('#held-picks'))).toBe('');
});

test('an old saved closing choice is not sent back when the state is saved again, with no axe violations', async () => {
  filterState = OLD_CHOICE;
  await open('pulls');
  await expect.poll(() => prTitles().length).toBe(4);

  await userEvent.click(choice('yes'));
  await expect.poll(() => saved.at(-1)?.pr.refs).toBe('yes');
  const body = saved.at(-1) as (typeof saved)[number];
  expect(body.pr).not.toHaveProperty('closes');
  expect(body.issue).not.toHaveProperty('closedBy');
  expect(await axeViolations(AA22)).toEqual([]);
});

test('on a 390px phone the refs filter is in the Filters sheet with 44px choices and no axe violations', async () => {
  await open('pulls', { width: 390 });
  await expect.poll(() => prTitles().length).toBe(4);
  expect(visible(bar())).toBe(false);

  await button(/^Filters/).click();
  await expect.poll(() => visible(sheetChoice('any'))).toBe(true);
  for (const value of ['any', 'yes', 'closes', 'refs', 'no'] as const) {
    const pill = sheetChoice(value);
    expect(pill.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await expect.poll(() => hitAreaAround(pill)).toEqual(PILL_HIT_AREA);
  }
  expect(await axeViolations(AA22)).toEqual([]);

  await userEvent.click(sheetChoice('no'));
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => prTitles().length).toBe(1);
  await expect
    .element(button('Remove filter: References no issue'))
    .toBeVisible();
});

test('on a phone the Issues page chip names the pick and removes it', async () => {
  await open('issues', { width: 390 });
  await button(/^Filters/).click();
  await userEvent.click(sheetChoice('yes'));
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => issueTitles().length).toBe(4);

  await button('Remove filter: Has a referencing pull request').click();
  await expect.poll(() => issueTitles().length).toBe(5);
});

test('the two choices split the issue list', async () => {
  await open('issues');
  await expect.poll(() => issueTitles().length).toBe(5);

  await userEvent.click(choice('yes'));
  await expect.poll(() => issueTitles().length).toBe(4);
  expect(rowsText('issue-rows')).toContain('Has a fix coming');
  expect(rowsText('issue-rows')).toContain('Only mentioned by work');
  expect(rowsText('issue-rows')).not.toContain('Nobody on it');

  await userEvent.click(choice('no'));
  await expect.poll(() => issueTitles().length).toBe(1);
  expect(rowsText('issue-rows')).toContain('Nobody on it');
});

test('a choice nothing backs is dimmed but can be pressed, and both are plain once backed (#7363)', async () => {
  const screen = await open('issues', {
    issues: [issue(24, 'Nobody on it'), issue(25, 'Nor on this')],
  });
  await expect
    .poll(() => choice('yes')?.getAttribute('data-no-match'))
    .toBe('true');
  await expect.element(choice('yes')).toBeEnabled();
  expect(choice('no').getAttribute('data-no-match')).not.toBe('true');

  await screen.unmount();
  forgetState();
  await open('issues', {
    issues: [
      issue(22, 'Referenced', [], [prLink(2)]),
      issue(24, 'Nobody on it'),
    ],
  });
  await expect.poll(() => visible(choice('yes'))).toBe(true);
  await expect
    .poll(() => choice('yes').getAttribute('data-no-match'))
    .not.toBe('true');
  expect(visible(choice('no'))).toBe(true);
});

// Picks "yes", in the sheet on a phone (where the choices are also measured).
async function pickYes(width: number, where: string) {
  if (width !== 390) {
    await userEvent.click(choice('yes'));
    await expect
      .poll(() => choice('yes').getAttribute('aria-checked'), {
        message: where,
      })
      .toBe('true');
    return;
  }
  await button(/^Filters/).click();
  await userEvent.click(sheetChoice('yes'));
  for (const value of ['any', 'yes', 'closes', 'refs', 'no'] as const)
    await expect
      .poll(() => hitAreaAround(sheetChoice(value)), { message: where })
      .toEqual(PILL_HIT_AREA);
}

// One test loops both pages, both themes and both widths: the filter bar is
// the same code in each.
test('the pull request and issue filter bars have no axe violations in light and dark at 390 and 1280px with the pick on', async () => {
  const cases = [390, 1280].flatMap((width) =>
    (['light', 'dark'] as const).flatMap((theme) =>
      (['pulls', 'issues'] as const).map((view) => ({ width, theme, view })),
    ),
  );
  for (const { width, theme, view } of cases) {
    const where = `${view} at ${width}px in ${theme}`;
    await scheme(theme);
    const screen = await open(view, { width });
    await pickYes(width, where);
    expect(await axeViolations(AA22), where).toEqual([]);
    await screen.unmount();
    forgetState();
  }
}, 60_000);
