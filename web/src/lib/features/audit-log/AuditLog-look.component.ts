import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  dashboardRead,
  resetDashboardRead,
} from '../../data/dashboard-read.svelte.ts';
import { AXE_TAGS, dialogAxe } from '../../dialogs/dialog-axe';
import AuditLog from './AuditLog.svelte';
import { subjectsInGroup } from './audit-event-label';

// How the audit log page looks with the app's styles: axe finds nothing, the
// page doesn't scroll sideways, and the By column folds under 1024px (#7072).
// Layout and contrast need a real browser; the page's behaviour is tested in
// AuditLog.component.ts.

const realFetch = window.fetch;

const SIZES = [390, 768, 1280] as const;
const SCHEMES = ['light', 'dark'] as const;

// Long repo names and actors are what push a table sideways.
const event = (id: number) => ({
  id,
  at: new Date(Date.now() - id * 60_000).toISOString(),
  type: 'forge_call',
  severity: id % 4 === 0 ? 'warn' : 'info',
  subject: id % 2 === 0 ? 'merge' : 'close',
  actor: 'a-contributor-with-a-rather-long-login-name',
  attrs: {
    repo: 'an-organisation-with-a-long-name/a-repository-with-a-long-name',
    number: String(1000 + id),
  },
});

async function open(width: number, scheme: 'light' | 'dark') {
  document.documentElement.setAttribute('data-theme', scheme);
  window.fetch = (async () =>
    new Response(
      JSON.stringify({
        events: Array.from({ length: 25 }, (_, i) => event(i + 1)),
        cut: false,
        nextBefore: 'older',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as unknown as typeof fetch;
  await page.viewport(width, 900);
  await render(AuditLog);
  await document.fonts.ready;
  // A phone gets cards (#7074), anything wider the table.
  await expect
    .element(
      width <= 760
        ? page.getByRole('region', { name: 'Events' })
        : page.getByRole('table'),
    )
    .toBeVisible();
}

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
});

afterEach(() => {
  window.fetch = realFetch;
  history.replaceState(history.state, '', location.pathname);
  document.documentElement.removeAttribute('data-theme');
});

const violations = async () =>
  (await axe.run(document.body, { runOnly: AXE_TAGS })).violations.map(
    (v) => `${v.id}: ${v.help}`,
  );

for (const width of SIZES) {
  for (const scheme of SCHEMES) {
    const at = `${width}px, ${scheme}`;

    test(`${at}: axe finds nothing on the page`, async () => {
      await open(width, scheme);
      expect(await violations()).toEqual([]);
    });

    test(`${at}: axe finds nothing with the custom range open`, async () => {
      await open(width, scheme);
      if (width <= 760) {
        await userEvent.click(page.getByRole('button', { name: /^Filters/ }));
      }
      await userEvent.click(
        page
          .getByRole('radiogroup', { name: 'When' })
          .getByRole('radio', { name: 'Custom…' }),
      );
      await expect.element(page.getByLabelText('From')).toBeVisible();
      expect(await violations()).toEqual([]);
    });

    if (width <= 760) {
      test(`${at}: axe finds nothing with the shared sheet open`, async () => {
        await open(width, scheme);
        await userEvent.click(page.getByRole('button', { name: /^Filters/ }));
        await expect
          .element(page.getByRole('button', { name: /^Show \d+ results?$/ }))
          .toBeVisible();
        expect(await violations()).toEqual([]);
      });
    }

    test(`${at}: the page does not scroll sideways`, async () => {
      await open(width, scheme);
      const root = document.documentElement;
      expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
    });
  }
}

for (const scheme of SCHEMES) {
  test(`axe finds nothing on the API requests tab (${scheme})`, async () => {
    await open(1280, scheme);
    await userEvent.click(page.getByRole('tab', { name: 'API requests' }));
    await expect
      .element(page.getByRole('tab', { name: 'API requests' }))
      .toHaveAttribute('aria-selected', 'true');
    expect(await violations()).toEqual([]);
  });
}

test('at 768px the By column is folded into the Target cell', async () => {
  await open(768, 'light');
  const th = document.querySelector('th.by') as HTMLElement;
  expect(getComputedStyle(th).display).toBe('none');
});

test('at 1280px the By column has its own column', async () => {
  await open(1280, 'light');
  const th = document.querySelector('th.by') as HTMLElement;
  expect(getComputedStyle(th).display).not.toBe('none');
});

test('at 390px the API requests cards fit the page', async () => {
  await open(390, 'light');
  await userEvent.click(page.getByRole('tab', { name: 'API requests' }));
  await expect
    .element(page.getByRole('tab', { name: 'API requests' }))
    .toHaveAttribute('aria-selected', 'true');
  const root = document.documentElement;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  expect(await violations()).toEqual([]);
});

// The size scale every filter control shares (#8331), on this page's own bar.
const box = (el: Element) => el.getBoundingClientRect();
const bar = () => document.querySelector('.filter-bar') as HTMLElement;
const custom = async () => {
  await userEvent.click(
    page
      .getByRole('radiogroup', { name: 'When' })
      .getByRole('radio', { name: 'Custom…' }),
  );
  await expect.element(page.getByLabelText('From')).toBeVisible();
};
const field = (name: string) =>
  page.getByLabelText(name).element() as HTMLInputElement;

for (const width of [1280, 768]) {
  test(`at ${width}px Clear filters is as high as every other control`, async () => {
    await open(width, 'light');
    const clear = bar().querySelector('#clear-filters-button') as Element;
    expect(box(clear).height).toBe(32);
  });

  test(`at ${width}px From and To are shared fields in a labelled row`, async () => {
    await open(width, 'light');
    await custom();
    const range = page.getByRole('group', { name: 'Range' }).element();
    const when = page.getByRole('radiogroup', { name: 'When' }).element();
    const label = (g: Element) =>
      box(g.querySelector('.filter-group-label') as Element);
    expect(label(range).left).toBe(label(when).left);
    expect(box(range.querySelector('.filter-pills') as Element).left).toBe(
      box(when.querySelector('.filter-pills') as Element).left,
    );
    for (const name of ['From', 'To']) {
      const input = field(name);
      expect(input.classList, name).toContain('filter-field');
      expect(box(input).height, name).toBe(32);
      expect(getComputedStyle(input).fontSize, name).toBe('13px');
      expect(getComputedStyle(input).borderRadius, name).toBe('6px');
    }
  });
}

test('on a phone From and To are 44px high with 16px text in the sheet', async () => {
  await open(390, 'light');
  await userEvent.click(page.getByRole('button', { name: /^Filters/ }));
  await custom();
  for (const name of ['From', 'To']) {
    const input = field(name);
    expect(box(input).height, name).toBeGreaterThanOrEqual(44);
    expect(getComputedStyle(input).fontSize, name).toBe('16px');
  }
  const root = document.documentElement;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
});

test('at 320px From and To line up and the sheet does not scroll sideways', async () => {
  await open(320, 'light');
  await userEvent.click(page.getByRole('button', { name: /^Filters/ }));
  await custom();
  expect(box(field('From')).left).toBe(box(field('To')).left);
  const body = document.querySelector('#filter-sheet-body') as HTMLElement;
  expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
});

for (const [width, height] of [
  [1280, 32],
  [390, 44],
] as const) {
  test(`at ${width}px the empty state's Clear filters is ${height}px high`, async () => {
    await page.viewport(width, 900);
    window.fetch = (async () =>
      new Response(JSON.stringify({ events: [], cut: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;
    history.replaceState(
      history.state,
      '',
      `${location.pathname}?outcome=warnings`,
    );
    await render(AuditLog);
    await expect.element(page.getByText('No events match.')).toBeVisible();
    const reset = document.querySelector('.empty .clear-filters') as Element;
    expect(box(reset).height).toBe(height);
  });
}

// ---- the states a reader opens: the event, Target, the chosen groups ----

// One event of each pill tone, with the longest labels.
const tones = [
  'renovate_rebase',
  'auto_merge',
  'retarget',
  'rerun_branch_checks',
  'update_branch',
  'merge',
].map((subject, i) => ({
  ...event(i + 1),
  subject,
  severity: subject === 'retarget' ? 'warn' : 'info',
}));

const lists = (repo: [string, number][]) => {
  const f = (list: [string, number][]) =>
    list.map(([value, count]) => ({ value, count }));
  return {
    severity: f([
      ['warn', 8],
      ['error', 2],
    ]),
    subject: f([[subjectsInGroup('Merging')[0] ?? '', 6]]),
    initiator: f([['user', 5]]),
    repo: f(repo),
    window: f([['24h', 10]]),
  };
};
const counts = lists([
  ['example-org/shop', 7],
  ['example-org/billing', 2],
  ['example-org/docs', 0],
]);

async function openWith(
  width: number,
  scheme: 'light' | 'dark',
  { events = [event(1), event(2)], facets = null as unknown, search = '' } = {},
) {
  document.documentElement.setAttribute('data-theme', scheme);
  dashboardRead.data = {
    repos: [
      {
        forge: 'github',
        fullName: 'example-org/shop',
        url: 'https://github.com/example-org/shop',
      },
    ],
  } as never;
  history.replaceState(history.state, '', `${location.pathname}${search}`);
  window.fetch = ((url: string) =>
    Promise.resolve(
      url.includes('/facets')
        ? new Response(JSON.stringify(facets ?? {}), {
            status: facets === null ? 404 : 200,
            headers: { 'Content-Type': 'application/json' },
          })
        : new Response(JSON.stringify({ events, cut: false }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
    )) as unknown as typeof fetch;
  await page.viewport(width, 900);
  await render(AuditLog);
  await document.fonts.ready;
  await expect
    .element(
      width <= 760
        ? page.getByRole('region', { name: 'Events' })
        : page.getByRole('table'),
    )
    .toBeVisible();
}

afterEach(() => resetDashboardRead());

const openSheet = async (width: number) => {
  if (width <= 760) {
    await userEvent.click(page.getByRole('button', { name: /^Filters/ }));
  }
};
const target = () => page.getByRole('combobox', { name: 'Target' });
const choice = (group: string, name: string) =>
  page
    .getByRole(group === 'Event' ? 'group' : 'radiogroup', { name: group })
    .getByRole(group === 'Event' ? 'button' : 'radio', {
      name: new RegExp(`^${name}( \\d+| matches nothing)?$`),
    });

for (const width of SIZES) {
  const eventDialog = () =>
    document.querySelector('dialog.ae-dialog') as HTMLDialogElement;
  test(`axe finds nothing in the event dialog (${width}px)`, async () => {
    const check = dialogAxe(eventDialog);
    await openWith(width, 'light');
    await userEvent.click(
      page.getByRole('button', { name: /^Open event/ }).first(),
    );
    await expect.poll(() => eventDialog()?.open).toBe(true);
    expect(await check.clean()).toEqual([]);
    expect(await check.contrastClean()).toEqual([]);
  });
}

for (const scheme of SCHEMES) {
  test(`axe covers every pill tone on a phone (${scheme})`, async () => {
    await openWith(390, scheme, { events: tones });
    for (const tone of ['ev-accent', 'ev-merged']) {
      expect(
        document.querySelector(`.event-pill.${tone}`),
        tone,
      ).not.toBeNull();
    }
    expect(await violations()).toEqual([]);
  });

  for (const width of [1280, 390]) {
    const at = `${scheme}, ${width}px`;

    test(`axe finds nothing with Target open (${at})`, async () => {
      await openWith(width, scheme);
      await openSheet(width);
      await userEvent.click(target());
      await expect.element(page.getByRole('option').first()).toBeVisible();
      expect(await violations()).toEqual([]);
    });

    test(`axe finds nothing when no repository matches (${at})`, async () => {
      await openWith(width, scheme);
      await openSheet(width);
      await userEvent.click(target());
      await userEvent.keyboard('zzz-no-such-repo');
      await expect
        .element(page.getByText('No repository matches'))
        .toBeVisible();
      expect(await violations()).toEqual([]);
    });

    test(`axe finds nothing with two groups chosen (${at})`, async () => {
      await openWith(width, scheme);
      await openSheet(width);
      const group = page.getByRole('group', { name: 'Event' });
      await userEvent.click(group.getByRole('button', { name: 'Merging' }));
      await userEvent.click(
        group.getByRole('button', { name: 'Close and reopen' }),
      );
      await expect
        .element(group)
        .toHaveAccessibleDescription('Choose one or more 2 chosen');
      expect(await violations()).toEqual([]);
    });

    test(`axe finds nothing with counts and a ruled-out choice (${at})`, async () => {
      await openWith(width, scheme, {
        facets: counts,
        search: '?repo=example-org%2Fdocs',
      });
      await openSheet(width);
      await userEvent.click(choice('Outcome', 'Warnings and errors'));
      await userEvent.click(choice('Event', 'Close and reopen'));
      // The pressed pill still shows its reason, which joins its name.
      await expect
        .element(
          page
            .getByRole('group', { name: 'Event' })
            .getByRole('button', { name: /Close and reopen matches nothing$/ }),
        )
        .toHaveAttribute('aria-pressed', 'true');
      await userEvent.click(target());
      expect(await violations()).toEqual([]);
    });
  }
}

test('the filter labels share one column and the Target box is 448px wide', async () => {
  await openWith(1280, 'light', { facets: counts });
  await expect.element(choice('Event', 'Merging')).toMatchTextContent(/6$/);
  const xs = [
    ...document.querySelectorAll('.audit-controls .filter-group'),
  ].map((g) => Math.round(box(g.querySelector('.filter-pills') as Element).x));
  expect(xs.length).toBeGreaterThan(1);
  expect(new Set(xs).size).toBe(1);
  expect(Math.round(box(target().element()).width)).toBe(448);
});
