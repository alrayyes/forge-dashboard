import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../data/dashboard-read.svelte.js';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../data/forges';
import { teachShippedForges } from '../../data/forges-fixture.js';
import RepositoriesSection from './RepositoriesSection.svelte';

// The Repositories filter box draws only what can change the list, and a toggle
// in a row must not move the control under the finger or lose focus. Which
// choices are offered is repositories.test.ts; this is the section doing it,
// with the app's styles, at the two widths the page has a layout for.
// Moved from tests/settings-repositories-offered-filters.spec.ts (#5931). What
// stays there needs the live Settings page: its own height and scroll.
// Ticket #5065.

const repo = (name: string, extra: Record<string, unknown> = {}) => ({
  forge: 'alpha',
  fullName: `owner/${name}`,
  url: `https://example.test/owner/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  ...extra,
});

const four = (extra: Record<string, unknown> = {}) => [
  repo('a', extra),
  repo('b'),
  repo('c'),
  repo('d'),
];

const realFetch = window.fetch;

// Every write answers 204 at once, unless a test holds it.
function answerWrites() {
  window.fetch = (() =>
    Promise.resolve(
      new Response(null, { status: 204 }),
    )) as unknown as typeof fetch;
}

async function open(
  width: number,
  repos: Record<string, unknown>[],
  height = 800,
  theme: 'light' | 'dark' = 'light',
) {
  document.documentElement.setAttribute('data-theme', theme);
  await page.viewport(width, height);
  // Vitest's frame fills its window; the page is as tall as its content.
  document.body.style.minHeight = '0';
  answerWrites();
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [],
    issues: [],
    repos,
    firstRefreshDone: true,
    // The schema's required fields the section never reads.
  } as never);
  const screen = await render(RepositoriesSection);
  // The page measures once its fonts are in; a late one would move a row.
  await document.fonts.ready;
  await expect
    .poll(() => document.getElementById('repositories-count'))
    .not.toBeNull();
  return screen;
}

beforeEach(() => {
  window.scrollTo({ top: 0, behavior: 'instant' });
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  document.documentElement.removeAttribute('data-theme');
  document.body.style.minHeight = '';
});

const group = (name: string) =>
  page.getByRole('radiogroup', { name, exact: true });
// A pill's name, with the count that follows it where it has one (#8673).
const pill = (groupName: string, name: string) =>
  group(groupName).getByRole('radio', {
    name: new RegExp(`^${name}( \\d+)?$`),
  });
// What each pill of a group reads, in the order drawn: its words and count.
const reads = (name: string) =>
  [...(group(name).elements()[0]?.querySelectorAll('button') ?? [])]
    .filter((b) => !b.hidden)
    .map((b) => b.textContent?.replace(/\s+/g, ' ').trim());
const toggle = (label: string, name: string) =>
  page.getByRole('button', { name: `${label} on owner/${name}`, exact: true });
const ignoreMenu = (name: string) =>
  page.getByRole('combobox', { name: new RegExp(`owner/${name}`) });
const searchbox = () => page.getByRole('searchbox');
// What the status line says, once it says it.
const said = (words: RegExp) =>
  expect
    .poll(() => document.getElementById('repositories-status')?.textContent)
    .toMatch(words);
const gone = (locator: { elements(): unknown[] }) =>
  expect.poll(() => locator.elements().length).toBe(0);
const held = () => page.getByTestId('held-room');
const rows = () =>
  [...document.querySelectorAll('#repositories-rows tr')].map(
    (r) => r.textContent ?? '',
  );

const onBody = () => document.activeElement === document.body;

// A control's distance from the top of the viewport.
const top = (control: { element(): Element }) =>
  control.element().getBoundingClientRect().top;
// A scroll lands on whole pixels, so a pixel either way is not a jump.
const expectUnmoved = (control: { element(): Element }, before: number) =>
  expect.poll(() => Math.abs(top(control) - before)).toBeLessThanOrEqual(1);
const reach = (control: { element(): Element }) =>
  control.element().scrollIntoView({ block: 'center', behavior: 'instant' });

const clean = async () =>
  (
    await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    })
  ).violations.map((v) => `${v.id}: ${v.help}`);

// An ignored row's Ignore icon is a tint, not the solid accent a row's primary
// action has (#6851); the badge still says which scope, so colour is not alone.
for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: an ignored repo's Ignore control is tinted, not solid accent`, async () => {
    await open(1280, four({ ignored: true, ignoredPRs: true }), 800, theme);
    // Ignored repos are hidden until asked for.
    await pill('Ignored', 'All').click();
    const select = ignoreMenu('a').element();
    const probe = document.body.appendChild(document.createElement('span'));
    probe.style.backgroundColor = 'var(--accent)';
    const accent = getComputedStyle(probe).backgroundColor;
    probe.style.backgroundColor = 'var(--accent-tint)';
    const tint = getComputedStyle(probe).backgroundColor;
    probe.remove();
    expect(getComputedStyle(select).backgroundColor).not.toBe(accent);
    expect(getComputedStyle(select).backgroundColor).toBe(tint);
    expect(
      select.closest('.ignore-control')?.querySelector('.repo-check'),
    ).not.toBeNull();
  });
}

const press = async (control: { element(): Element }) => {
  (control.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
};

// A window taller than the page has no scroll at all, and unused height under
// the content that the room has to cover before anything can scroll.
for (const [width, height] of [
  [820, 1180],
  [1280, 1440],
] as const) {
  for (const [when, extra, name] of [
    ['appears', {}, 'b'],
    ['goes', { rebaseBots: true, rebaseBotsOwn: true }, 'a'],
  ] as const) {
    test(`${width}x${height}: the control stays put when a group ${when} and is undone`, async () => {
      await open(width, four(extra), height);
      const control = toggle('Rebase bots', name);
      const before = top(control);
      const counts = when === 'appears' ? [1, 0] : [0, 1];

      for (const count of counts) {
        await control.click();
        await expect.poll(() => group('Setting').elements().length).toBe(count);
        await expectUnmoved(control, before);
      }
      // Back where it started, so no blank room is left over.
      await gone(held());
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test(`${width}px, ${theme}: draws no group that cannot change the list`, async () => {
      await open(width, [repo('a'), repo('b')], 800, theme);
      for (const name of ['Forge', 'Ignored', 'Setting']) {
        await gone(group(name));
        const words = [...document.querySelectorAll('.filter-bar *')].filter(
          (e) => e.textContent?.trim() === name,
        );
        expect(words).toHaveLength(0);
      }
      await expect.element(searchbox()).toBeVisible();
      expect(await clean()).toEqual([]);
    });

    test(`${width}px, ${theme}: the Setting group follows a toggled row, which stays put`, async () => {
      await open(width, [repo('a'), repo('b')], 800, theme);
      const control = toggle('Auto-update', 'a');

      await control.click();
      for (const name of ['All', 'Default', 'Own']) {
        await expect.element(pill('Setting', name)).toBeVisible();
      }
      expect(await clean()).toEqual([]);

      await control.click();
      await gone(group('Setting'));
      const names = rows();
      expect(names).toHaveLength(2);
      expect(names[0]).toMatch(/owner\/a/);
      expect(names[1]).toMatch(/owner\/b/);
    });

    test(`${width}px, ${theme}: one repo has no filter bar, and axe is clean`, async () => {
      await open(width, [repo('a')], 800, theme);
      await gone(page.getByRole('search'));
      expect(await clean()).toEqual([]);
    });

    test(`${width}px, ${theme}: Clear filters works over one row, with no search box`, async () => {
      await open(
        width,
        [
          repo('a', { autoUpdateBranch: true, autoUpdateBranchOwn: true }),
          repo('b'),
        ],
        800,
        theme,
      );
      await pill('Setting', 'Own').click();
      await gone(searchbox());
      expect(await clean()).toEqual([]);
      await press(page.getByRole('button', { name: 'Clear filters' }));
      await expect.poll(() => rows().length).toBe(2);
      await expect.element(searchbox()).toHaveFocus();
    });

    test(`${width}px, ${theme}: it stays put when a group goes from a page not yet scrolled`, async () => {
      await open(
        width,
        four({ rebaseBots: true, rebaseBotsOwn: true }),
        800,
        theme,
      );
      const control = toggle('Rebase bots', 'a');
      // A phone has to scroll to reach the first card; a desktop does not.
      reach(control);
      const before = top(control);

      await control.click();
      await gone(group('Setting'));
      await expectUnmoved(control, before);
      expect(await clean()).toEqual([]);

      // The room made for it goes with the next filter change.
      await searchbox().fill('owner');
      await gone(held());
    });
  }
}

for (const width of [390, 1280]) {
  test(`${width}px: a group that goes with its own pick leaves focus on a control`, async () => {
    await open(width, [
      repo('a', { autoUpdateBranch: true, autoUpdateBranchOwn: true }),
      repo('b'),
    ]);
    await pill('Setting', 'Own').click();
    // Back on the default, so no repo has its own setting.
    await toggle('Auto-update', 'a').click();
    // The pick keeps the group, to be undone.
    await expect
      .element(pill('Setting', 'Own'))
      .toHaveAttribute('aria-checked', 'true');
    await press(pill('Setting', 'All'));
    await gone(group('Setting'));
    await expect.element(searchbox()).toHaveFocus();
    expect(onBody()).toBe(false);
  });

  test(`${width}px: the toggled control stays where it is as a group comes and goes`, async () => {
    await open(width, four());
    const control = toggle('Rebase bots', 'b');
    reach(control);
    const before = top(control);

    await control.click();
    await expect.element(group('Setting')).toBeVisible();
    await expectUnmoved(control, before);

    await control.click();
    await gone(group('Setting'));
    await expectUnmoved(control, before);
  });

  test(`${width}px: the Ignore menu stays where it is, ignored and undone`, async () => {
    await open(width, four());
    const menu = ignoreMenu('b');
    reach(menu);
    const before = top(menu);

    // Twice over, so a part of a pixel left behind each time would show.
    for (const _round of [1, 2]) {
      await menu.selectOptions('both');
      await said(/is now ignored/);
      await expect.element(group('Ignored')).toBeVisible();
      await expectUnmoved(menu, before);

      await menu.selectOptions('');
      await said(/no longer ignored/);
      await expectUnmoved(menu, before);
      await gone(held());
    }
  });

  // The status line sits above every row, so saying what is happening, or that
  // it failed, moves a row as much as the write does.
  test(`${width}px: a row stays put while its write is pending and when it fails`, async () => {
    await open(width, four());
    // Its answer is one short line, so the failures below are what grow it.
    await toggle('Auto-update', 'a').click();
    await said(/Auto-update turned on/);

    let release = () => {};
    window.fetch = (async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return new Response(null, { status: 500 });
    }) as unknown as typeof fetch;

    for (const [control, act, pending] of [
      [
        ignoreMenu('c'),
        (c: ReturnType<typeof ignoreMenu>) => c.selectOptions('both'),
        'Ignoring owner/c',
      ],
      [
        toggle('Auto-update', 'd'),
        (c: ReturnType<typeof ignoreMenu>) => c.click(),
        'Turning auto-update on',
      ],
      [
        toggle('Rebase bots', 'd'),
        (c: ReturnType<typeof ignoreMenu>) => c.click(),
        'Turning on rebase bots',
      ],
    ] as const) {
      reach(control);
      const before = top(control);

      await act(control as ReturnType<typeof ignoreMenu>);
      await said(new RegExp(pending));
      await expectUnmoved(control, before);

      release();
      await said(/Couldn/);
      await expectUnmoved(control, before);
    }
  });

  test(`${width}px: the search box stays while a toggled row is still listed`, async () => {
    await open(width, [
      repo('a'),
      repo('b'),
      repo('c', { autoUpdateBranch: true, autoUpdateBranchOwn: true }),
    ]);
    await pill('Setting', 'Default').click();
    await toggle('Auto-update', 'a').click();
    // Everything below is already true until the write has been applied.
    await said(/Auto-update turned on/);
    expect(
      document.getElementById('repositories-count')?.textContent,
    ).toContain('2');
    expect(rows()).toHaveLength(2);
    await expect.element(searchbox()).toBeVisible();
  });

  test(`${width}px: focus from a group that goes lands on a pressed pill`, async () => {
    await open(width, [
      repo('a', { autoUpdateBranch: true, autoUpdateBranchOwn: true }),
      repo('b', { forge: 'beta' }),
      repo('c', { forge: 'beta' }),
    ]);
    await pill('Setting', 'Own').click();
    await toggle('Auto-update', 'a').click();
    await press(pill('Setting', 'All'));
    await gone(group('Setting'));
    await expect.element(pill('Forge', 'All')).toHaveFocus();
  });

  test(`${width}px: focus from a bar that goes lands on the first row`, async () => {
    await open(width, [repo('a', { ignored: true, ignoredPRs: true })]);
    await pill('Ignored', 'All').click();
    await ignoreMenu('a').selectOptions('');
    await said(/no longer ignored/);
    await press(pill('Ignored', 'Hide'));
    await gone(page.getByRole('search'));
    await expect
      .poll(() => document.activeElement)
      .toBe(document.querySelector('#repositories-rows a'));
    expect(onBody()).toBe(false);
  });

  test(`${width}px: one ignored repo keeps the way to see it`, async () => {
    await open(width, [repo('a', { ignored: true, ignoredPRs: true })]);
    await pill('Ignored', 'All').click();
    expect(rows()).toHaveLength(1);
  });
}

// The letter badge is decoration; a phone gives its room to the name (#6212).
for (const [width, shown] of [
  [390, false],
  [768, true],
  [1280, true],
] as const) {
  test(`${width}px: the letter badge is ${shown ? 'drawn' : 'hidden'}`, async () => {
    await open(width, [repo('a')]);
    const logo = document.querySelector(
      '#repositories-rows span.repo-logo',
    ) as HTMLElement;
    await expect.poll(() => logo.getClientRects().length > 0).toBe(shown);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(await clean()).toEqual([]);
  });
}

// A phone has no column headers to say what the icons are, so each says it
// underneath; a desktop has the headers (#6211).
for (const width of [390, 768, 1280]) {
  test(`${width}px: the controls ${width <= 760 ? 'carry' : 'leave out'} their labels`, async () => {
    await open(width, [repo('a')]);
    for (const [word, control] of [
      ['Auto-update', toggle('Auto-update', 'a')],
      ['Rebase bots', toggle('Rebase bots', 'a')],
      ['Ignore', ignoreMenu('a')],
    ] as const) {
      const label = [
        ...document.querySelectorAll<HTMLElement>(
          '#repositories-rows .control-label',
        ),
      ].find((l) => l.textContent?.trim() === word) as HTMLElement;
      expect(label).toBeDefined();
      if (width > 760) {
        expect(label.getClientRects()).toHaveLength(0);
        continue;
      }
      const above = control.element().getBoundingClientRect();
      const under = label.getBoundingClientRect();
      expect(under.top).toBeGreaterThanOrEqual(above.bottom - 0.5);
      const middle = (r: DOMRect) => r.left + r.width / 2;
      expect(Math.abs(middle(under) - middle(above))).toBeLessThanOrEqual(1);
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(await clean()).toEqual([]);
  });
}

// The owner ignored their private repos and could not find them: the group
// read Hide, Show, Only, so nothing said "All" (#6796).
for (const width of [390, 768, 1280]) {
  test(`${width}px: an All pill lists the ignored repos with the rest, axe clean`, async () => {
    await open(width, [
      repo('open'),
      repo('secret', { ignored: true, ignoredPRs: true, ignoredIssues: true }),
    ]);
    expect(rows()).toHaveLength(1);
    // All first, as in every other group, and Hide stays the pressed default.
    // Tab order is drawn order, so this is also the keyboard order (#6826).
    expect(
      group('Ignored')
        .elements()[0]
        .querySelectorAll('button')
        .values()
        .map((b) => b.textContent?.replace(/\s+/g, ' ').trim())
        .toArray(),
    ).toEqual(['All', 'Hide 1', 'Only 1']);
    await expect
      .element(pill('Ignored', 'Hide'))
      .toHaveAttribute('aria-checked', 'true');
    await pill('Ignored', 'All').click();
    await expect
      .element(pill('Ignored', 'All'))
      .toHaveAttribute('aria-checked', 'true');
    expect(rows()).toHaveLength(2);
    expect(rows().some((r) => r.includes('owner/secret'))).toBe(true);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(await clean()).toEqual([]);
  });
}

// The Ignore icon says which scope is ignored, not only that something is
// (#6797): a different mark for each of the three, and none when not ignored.
const markOf = (name: string) => {
  const cell = ignoreMenu(name).element().closest('.ignore-control');
  return cell?.querySelector('.repo-check')?.outerHTML ?? '';
};

for (const width of [390, 768, 1280]) {
  test(`${width}px: the Ignore icon differs for PRs, issues, both and off`, async () => {
    await open(width, [
      repo('p', { ignored: true, ignoredPRs: true }),
      repo('i', { ignored: true, ignoredIssues: true }),
      repo('b', { ignored: true, ignoredPRs: true, ignoredIssues: true }),
      repo('n'),
    ]);
    await pill('Ignored', 'All').click();
    const marks = ['p', 'i', 'b', 'n'].map(markOf);
    expect(marks[3]).toBe('');
    expect(new Set(marks).size).toBe(4);
    // A letter for each single scope, the tick for both.
    const glyph = (name: string) =>
      ignoreMenu(name)
        .element()
        .closest('.ignore-control')
        ?.querySelector('.repo-check text')?.textContent;
    expect(glyph('p')).toBe('P');
    expect(glyph('i')).toBe('I');
    expect(glyph('b')).toBeUndefined();
    // The tip names the scope for the pointer; the select says it to a reader.
    const tip = (name: string) =>
      ignoreMenu(name)
        .element()
        .closest('.ignore-control')
        ?.getAttribute('data-tip');
    expect(tip('p')).toContain('pull requests');
    expect(tip('p')).not.toContain('issues');
    expect(tip('i')).toContain('issues');
    expect(tip('i')).not.toContain('pull requests');
    expect(tip('b')).toContain('pull requests and issues');
    expect((ignoreMenu('i').element() as HTMLSelectElement).value).toBe(
      'issues',
    );
    expect(await clean()).toEqual([]);
  });

  test(`${width}px: changing the scope redraws the icon and the row stays put`, async () => {
    await open(width, four({ ignored: true, ignoredPRs: true }));
    await pill('Ignored', 'All').click();
    const menu = ignoreMenu('a');
    reach(menu);
    const before = top(menu);
    const prs = markOf('a');
    await menu.selectOptions('issues');
    await said(/is now ignored/);
    await expect.poll(() => markOf('a')).not.toBe(prs);
    await expectUnmoved(menu, before);
    await menu.selectOptions('both');
    await said(/is now ignored/);
    expect(markOf('a')).not.toBe('');
    await expectUnmoved(menu, before);
  });
}

test("each forge pill carries its forge's mark", async () => {
  registerForgeCapabilities([
    { forge: 'alpha', capabilities: { brandMark: 'github' } },
    { forge: 'beta', capabilities: { brandMark: 'forgejo' } },
  ] as never);
  await open(1280, four({ forge: 'beta' }));

  await expect
    .poll(() =>
      [
        ...document.querySelectorAll(
          '[aria-labelledby="repositories-forge-label"] svg.forge-mark',
        ),
      ]
        .map((m) => m.getAttribute('data-mark'))
        .sort(),
    )
    .toEqual(['forgejo', 'github']);
});

test("a result row's Forge badge draws the forge's mark (#8510)", async () => {
  teachShippedForges();
  await open(1280, [repo('a', { forge: 'github' })]);
  const cell = document.querySelector('td[data-label="Forge"]') as HTMLElement;
  expect(cell.querySelector('.forge-badge svg.forge-mark')).not.toBeNull();
  expect(cell.textContent?.trim()).toBe('GitHub');
});

// What a repo name search matched is marked (#8470).
test('a search marks every occurrence in each listed name, and keeps focus', async () => {
  await open(1280, [repo('owl-owl'), repo('owl'), repo('cat')]);
  const marked = () =>
    [...document.querySelectorAll('#repositories-rows mark')].map(
      (m) => m.textContent,
    );

  await searchbox().fill('OWL');

  await expect.poll(marked).toEqual(['owl', 'owl', 'owl']);
  await expect.element(searchbox()).toHaveFocus();
  await expect
    .element(page.getByRole('link', { name: 'owner/owl', exact: true }))
    .toBeVisible();
  expect(await clean()).toEqual([]);
  await expect
    .poll(() => document.querySelector('#repositories-rows mark[data-flash]'))
    .not.toBeNull();
  await searchbox().fill('');
  await expect.poll(marked).toEqual([]);
});

test('a phone shows a name whole when the match is past its cut', async () => {
  const long = `${'a-long-repository-name-'.repeat(4)}needle`;
  await open(320, [repo(long), ...four()]);

  await searchbox().fill('needle');

  await expect
    .poll(() => {
      const mark = document.querySelector('#repositories-rows mark');
      const name = mark?.closest('.repo-line-name');
      if (!mark || !name) return false;
      return (
        mark.getBoundingClientRect().right <=
        name.getBoundingClientRect().right + 1
      );
    })
    .toBe(true);
});

// Each choice says how many repos it would list, All says nothing (#8673).
const counted = () => [
  repo('a', { autoUpdateBranch: true, autoUpdateBranchOwn: true }),
  repo('b'),
  repo('c', { forge: 'beta' }),
  repo('owl', { ignored: true, ignoredPRs: true, ignoredIssues: true }),
];

for (const width of [320, 1280]) {
  test(`${width}px: the Forge, Ignored and Setting pills count and follow the search`, async () => {
    await open(width, counted());

    expect(reads('Forge')).toEqual(['All', 'alpha 2', 'beta 1']);
    expect(reads('Ignored')).toEqual(['All', 'Hide 3', 'Only 1']);
    expect(reads('Setting')).toEqual(['All', 'Default 2', 'Own 1']);

    await searchbox().fill('owl');

    await expect
      .poll(() => reads('Ignored'))
      .toEqual(['All', 'Hide 0', 'Only 1']);
    await expect
      .element(pill('Ignored', 'Only'))
      .not.toHaveAttribute('data-no-match');
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(await clean()).toEqual([]);
  });
}

test('a count of nothing dims its pill with the reason, and a toggle recounts', async () => {
  await open(1280, counted());
  await searchbox().fill('owl');
  await pill('Ignored', 'All').click();

  const hide = pill('Ignored', 'Hide');
  await expect.element(hide).toHaveTextContent('Hide 0');
  await expect.element(hide).toHaveAttribute('data-no-match', 'true');
  await expect.element(hide).toHaveAccessibleDescription(/.+/);

  await searchbox().fill('');
  await toggle('Auto-update', 'b').click();

  await expect
    .poll(() => reads('Setting'))
    .toEqual(['All', 'Default 2', 'Own 2']);
});
