import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  dashboardRead,
  resetDashboardRead,
} from '../../data/dashboard-read.svelte.ts';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../data/forges';
import { setTimezoneSetting } from '../../time.svelte.ts';
import AuditLog from './AuditLog.svelte';
import { subjectsInGroup } from './audit-event-label';

// The audit log page reading /api/v1/server-events and drawing it (#7072).

const realFetch = window.fetch;
// The zone saved in Settings, which every page follows (#7473). The browser's
// own zone is whatever the runner has, so no test depends on it.
beforeEach(async () => {
  // The table layout; the phone tests below narrow it themselves.
  await page.viewport(1280, 900);
  setTimezoneSetting('Pacific/Auckland');
});
afterEach(() => {
  resetForgeCapabilities();
  window.fetch = realFetch;
  setTimezoneSetting('');
  history.replaceState(history.state, '', location.pathname);
});

// Event takes several choices (toggle buttons in a group); the rest take one
// (a radio group, #8335).
const pill = (group: string, name: string) =>
  group === 'Event'
    ? page.getByRole('group', { name: group }).getByRole('button', { name })
    : page
        .getByRole('radiogroup', { name: group })
        .getByRole('radio', { name });
const tab = (name: string) => page.getByRole('tab', { name });

const event = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  at: new Date(Date.now() - (100 - id) * 60_000).toISOString(),
  type: 'forge_call',
  severity: 'info',
  subject: 'merge',
  actor: 'ryan',
  attrs: { repo: 'acme/widgets', number: String(id) },
  ...over,
});

let facetsBody: unknown = null;
let facetUrls: string[] = [];
beforeEach(() => {
  facetsBody = null;
  facetUrls = [];
});

// Answers each read in turn and remembers the URLs it was asked for.
function serve(...pages: unknown[]) {
  const urls: string[] = [];
  window.fetch = ((url: string) => {
    // The counts are a read of their own: kept apart, so the tests of the
    // list count only the list's reads. Unanswered, the page draws no counts.
    if (url.includes('/facets')) {
      facetUrls.push(url);
      return Promise.resolve(
        facetsBody === null
          ? new Response('{}', { status: 404 })
          : new Response(
              JSON.stringify(
                typeof facetsBody === 'function'
                  ? (facetsBody as (u: string) => unknown)(url)
                  : facetsBody,
              ),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
      );
    }
    urls.push(url);
    const body = pages[Math.min(urls.length - 1, pages.length - 1)];
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }) as unknown as typeof fetch;
  return urls;
}

const subjectsOf = (url: string | undefined) =>
  new URL(url ?? '', 'http://x').searchParams.getAll('subject');

const twoEvents = () =>
  serve({
    events: [event(1), event(2, { severity: 'warn', subject: 'close' })],
    cut: false,
  });

const rowTexts = () =>
  [...document.querySelectorAll('tbody tr:not(.day)')].map(
    (r) => r.textContent ?? '',
  );

test('lists the newest event first', async () => {
  twoEvents();
  render(AuditLog);
  await expect.element(page.getByText('Failed')).toBeVisible();
  expect(rowTexts()[0]).toContain('Closed');
});

test('says Done for an action that went through', async () => {
  twoEvents();
  render(AuditLog);
  await expect.element(page.getByText('Done')).toBeVisible();
});

test('asks for forge calls by default', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(page.getByText('No events match.')).toBeVisible();
  expect(urls[0]).toContain('type=forge_call');
});

test('two selected groups ask for exactly their subjects', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(pill('Event', 'Merging'));
  await userEvent.click(pill('Event', 'Close and reopen'));
  await expect
    .poll(() => subjectsOf(urls.at(-1)).toSorted((a, b) => a.localeCompare(b)))
    .toEqual(
      [
        ...subjectsInGroup('Merging'),
        ...subjectsInGroup('Close and reopen'),
      ].toSorted((a, b) => a.localeCompare(b)),
    );
});

test('Any clears the selected groups', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(pill('Event', 'Merging'));
  await userEvent.click(pill('Event', 'Any'));
  await expect.poll(() => subjectsOf(urls.at(-1))).toEqual([]);
});

test('the Event group says to choose one or more and counts what is chosen', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  const group = page.getByRole('group', { name: 'Event' });
  await expect.element(group).toHaveAccessibleDescription('Choose one or more');
  expect(document.querySelector('.filter-group-badge')).toBeNull();
  await userEvent.click(pill('Event', 'Merging'));
  await userEvent.click(pill('Event', 'Close and reopen'));
  await expect
    .element(group)
    .toHaveAccessibleDescription('Choose one or more 2 chosen');
  expect(document.querySelector('.filter-group-badge')?.textContent).toContain(
    '2',
  );
  await userEvent.click(pill('Event', 'Any'));
  expect(document.querySelector('.filter-group-badge')).toBeNull();
  await expect.element(group).toHaveAccessibleDescription('Choose one or more');
});

test('only the Event group carries the hint', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(pill('Event', 'Any')).toBeVisible();
  for (const name of ['Outcome', 'Target', 'By', 'When']) {
    const g = page.getByRole('radiogroup', { name }).query();
    if (g) expect(g.hasAttribute('aria-describedby')).toBe(false);
  }
  expect(document.querySelectorAll('.filter-group-hint')).toHaveLength(1);
});

test('the sheet copy of the Event group has the hint and the badge too', async () => {
  await page.viewport(390, 844);
  twoEvents();
  render(AuditLog);
  await userEvent.click(filtersButton());
  await userEvent.click(pill('Event', 'Merging'));
  const sheet = sheetEl();
  expect(sheet?.querySelectorAll('.filter-group-hint')).toHaveLength(1);
  expect(sheet?.querySelector('.filter-group-badge')?.textContent).toContain(
    '1',
  );
});

test('the Action filter is hidden for API requests', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(tab('API requests'));
  await expect
    .element(page.getByRole('group', { name: 'Event' }))
    .not.toBeInTheDocument();
});

test('Errors only is not offered for forge actions', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(pill('Outcome', 'Errors only')).not.toBeInTheDocument();
});

test('Errors only is offered for API requests', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(tab('API requests'));
  await expect.element(pill('Outcome', 'Errors only')).toBeInTheDocument();
});

test('there is no Everything tab', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(page.getByRole('tablist')).toBeVisible();
  expect(document.querySelectorAll('[role="tab"]')).toHaveLength(2);
});

test('each tab keeps its own filters', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(pill('Outcome', 'Warnings and errors'));
  await userEvent.click(tab('API requests'));
  await expect.poll(() => urls.at(-1)).toContain('type=request');
  expect(paramOf(urls.at(-1), 'minSeverity')).toBeNull();
  await userEvent.click(pill('Outcome', 'Errors only'));
  await userEvent.click(tab('Forge actions'));
  await expect
    .element(pill('Outcome', 'Warnings and errors'))
    .toHaveAttribute('aria-checked', 'true');
});

test('a filter shows in the address and a tab change adds a history entry', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  // Counted by calls: the browser caps history.length at 50, so a long run of
  // tests in one page can't be told apart by it.
  const push = vi.spyOn(history, 'pushState');
  try {
    await userEvent.click(pill('Outcome', 'Warnings and errors'));
    expect(location.search).toContain('outcome=warnings');
    expect(push).not.toHaveBeenCalled();
    await userEvent.click(tab('API requests'));
    expect(location.search).toContain('tab=requests');
    expect(push).toHaveBeenCalledTimes(1);
  } finally {
    push.mockRestore();
  }
});

test('Clear filters is disabled on the default and resets this tab', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  const clear = page.getByRole('button', { name: 'Clear filters' }).first();
  await expect.element(clear).toBeDisabled();
  await userEvent.click(pill('Event', 'Merging'));
  await expect.element(clear).toBeEnabled();
  await userEvent.click(clear);
  await expect.poll(() => subjectsOf(urls.at(-1))).toEqual([]);
  await expect.element(clear).toBeDisabled();
});

test('Clear filters resets only the tab it is pressed on', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  const clear = () =>
    document.querySelector<HTMLButtonElement>('#clear-filters-button');
  await expect.poll(() => clear()?.disabled).toBe(true);
  await userEvent.click(pill('Outcome', 'Warnings and errors'));
  await expect.poll(() => clear()?.disabled).toBe(false);
  await userEvent.click(tab('API requests'));
  await expect.poll(() => clear()?.disabled).toBe(true);
  await userEvent.click(tab('Forge actions'));
  await userEvent.click(clear() as HTMLButtonElement);
  await expect.poll(() => clear()?.disabled).toBe(true);
  await expect
    .element(pill('Outcome', 'Any'))
    .toHaveAttribute('aria-checked', 'true');
});

test('neither view has an empty By column', async () => {
  serve(
    { events: [event(1), event(2)], cut: false },
    {
      events: [event(3, { type: 'request', method: 'POST', actor: 'ryan' })],
      cut: false,
    },
  );
  render(AuditLog);
  for (const name of ['Forge actions', 'API requests']) {
    await userEvent.click(tab(name));
    await expect.element(tab(name)).toHaveAttribute('aria-selected', 'true');
    const cells = () => [
      ...document.querySelectorAll<HTMLElement>('tbody td.by'),
    ];
    await expect.poll(() => cells().length).toBeGreaterThan(0);
    for (const cell of cells()) {
      expect(cell.innerText.trim()).not.toBe('');
    }
  }
});

test('a target in an untracked repository is plain text', async () => {
  serve({
    events: [
      event(1, {
        attrs: { forge: 'github', repo: 'stranger/elsewhere', number: '4' },
      }),
    ],
    cut: false,
  });
  render(AuditLog);
  await expect.element(page.getByText('stranger/elsewhere#4')).toBeVisible();
  await expect
    .element(page.getByRole('link', { name: 'stranger/elsewhere#4' }))
    .not.toBeInTheDocument();
});

test('the empty state offers Clear filters when a filter is on', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(pill('Outcome', 'Warnings and errors'));
  await expect.element(page.getByText('No events match.')).toBeVisible();
  expect(
    page.getByRole('button', { name: 'Clear filters' }).elements(),
  ).toHaveLength(2);
});

test('a tab change in the address is read on load', async () => {
  history.replaceState(history.state, '', `${location.pathname}?tab=requests`);
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await expect.poll(() => urls[0]).toContain('type=request');
  await expect
    .element(tab('API requests'))
    .toHaveAttribute('aria-selected', 'true');
});

test('names the zone and offset in the header line', async () => {
  serve({ events: [event(1)], cut: false });
  render(AuditLog);
  await expect
    .element(
      page.getByText(
        /1 shown · newest first · times in .+ \(UTC[+-]\d\d:\d\d\)/,
      ),
    )
    .toBeVisible();
});

test('a day group is headed Today with its date', async () => {
  // Early afternoon in Auckland. On the real clock, the event a minute old is
  // yesterday's for the first minute after midnight there (#8620).
  vi.setSystemTime(new Date('2026-12-25T00:00:00Z'));
  try {
    serve({ events: [event(99)], cut: false });
    render(AuditLog);
    await expect
      .element(page.getByText('Today', { exact: true }))
      .toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

test('an API request row shows its method and duration', async () => {
  history.replaceState(history.state, '', `${location.pathname}?tab=requests`);
  serve({
    events: [
      event(1, {
        type: 'request',
        subject: '/api/v1/merge',
        method: 'POST',
        status: 409,
        severity: 'warn',
        durationMs: 1200,
      }),
    ],
    cut: false,
  });
  render(AuditLog);
  await expect.element(page.getByText('POST', { exact: true })).toBeVisible();
  await expect.element(page.getByText('1.2 s')).toBeVisible();
  await expect.element(page.getByText('409 Conflict')).toBeVisible();
});

const markOf = (forge: string, repo: string) =>
  [...document.querySelectorAll('.event-row .target')]
    .find((t) => t.textContent?.includes(repo))
    ?.querySelector(`svg.forge-mark[data-mark="${forge}"]`);

test('a target leads with its forge mark when the events come from two forges (#7860)', async () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub', brandMark: 'github' } },
    {
      forge: 'forgejo',
      capabilities: { label: 'Forgejo', brandMark: 'forgejo' },
    },
  ]);
  serve({
    events: [
      event(1, {
        attrs: { forge: 'github', repo: 'acme/widgets', number: '1' },
      }),
      event(2, {
        attrs: { forge: 'forgejo', repo: 'team/tools', number: '2' },
      }),
    ],
    cut: false,
  });
  render(AuditLog);
  await expect.element(page.getByText('acme/widgets#1')).toBeVisible();

  expect(markOf('github', 'acme/widgets')).not.toBeNull();
  expect(markOf('forgejo', 'team/tools')).not.toBeNull();
  const target = markOf('github', 'acme/widgets')?.closest('.target');
  expect(
    target?.firstElementChild?.querySelector('svg.forge-mark'),
  ).not.toBeNull();
  expect(target?.querySelector('.sr-only')?.textContent).toBe('GitHub');
  expect(
    target?.querySelector('svg.forge-mark')?.getAttribute('aria-hidden'),
  ).toBe('true');
  expect(document.querySelector('.event-row .forge-badge')).toBeNull();
});

test('a target keeps its forge mark when the events come from one forge (#8382)', async () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub', brandMark: 'github' } },
  ]);
  serve({
    events: [
      event(1, {
        attrs: { forge: 'github', repo: 'acme/widgets', number: '1' },
      }),
      event(2, { attrs: { forge: 'github', repo: 'acme/tools', number: '2' } }),
    ],
    cut: false,
  });
  render(AuditLog);
  await expect.element(page.getByText('acme/widgets#1')).toBeVisible();

  expect(markOf('github', 'acme/widgets')).not.toBeNull();
  expect(markOf('github', 'acme/tools')).not.toBeNull();
  expect(document.querySelector('.event-row .forge-badge')).toBeNull();
});

test('a target with a tracked repo is a link to the item', async () => {
  dashboardRead.data = {
    repos: [
      {
        forge: 'github',
        fullName: 'acme/widgets',
        url: 'https://github.com/acme/widgets',
      },
    ],
  } as never;
  serve({
    events: [
      event(7, {
        attrs: {
          forge: 'github',
          repo: 'acme/widgets',
          number: '7',
          initiator: 'user',
        },
      }),
    ],
    cut: false,
  });
  render(AuditLog);
  const link = page.getByRole('link', { name: 'acme/widgets#7' });
  await expect
    .element(link)
    .toHaveAttribute('href', 'https://github.com/acme/widgets/issues/7');
  resetDashboardRead();
});

test('By is a grey pill: You, Automation or Server', async () => {
  serve({
    events: [
      event(1, { attrs: { repo: 'acme/widgets', initiator: 'user' } }),
      event(2, { attrs: { repo: 'acme/widgets', initiator: 'auto_merge' } }),
      event(3, { attrs: { repo: 'acme/widgets' } }),
    ],
    cut: false,
  });
  await page.viewport(1280, 900);
  render(AuditLog);
  const by = page.getByTestId('by-pill');
  await expect.element(by.filter({ hasText: 'You' })).toBeVisible();
  await expect.element(by.filter({ hasText: 'Automation' })).toBeVisible();
  await expect.element(by.filter({ hasText: 'Server' })).toBeVisible();
});

test('the filters run Outcome, Event, Target, By, When', async () => {
  serve({
    events: [event(1, { attrs: { repo: 'acme/widgets' } })],
    cut: false,
  });
  await page.viewport(1280, 900);
  render(AuditLog);
  const heads = [
    ...document.querySelectorAll(
      '[role="group"] .filter-group-label, [role="radiogroup"] .filter-group-label',
    ),
  ].map((l) => l.textContent?.trim());
  expect(heads).toEqual(['Outcome', 'Event', 'Target', 'By', 'When']);
});

const initiatorsOf = (url: string | undefined) =>
  new URL(url ?? '', 'http://x').searchParams.getAll('initiator');

test('By offers Anyone, You, Automation and Server and sends the matching initiators', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await expect
    .element(pill('By', 'Anyone'))
    .toHaveAttribute('aria-checked', 'true');
  expect(initiatorsOf(urls[0])).toEqual([]);
  await userEvent.click(pill('By', 'You'));
  await expect.poll(() => initiatorsOf(urls.at(-1))).toEqual(['user']);
  await userEvent.click(pill('By', 'Automation'));
  await expect
    .poll(() => initiatorsOf(urls.at(-1)))
    .toEqual([
      'auto_merge',
      'auto_update_branch',
      'queued_action',
      'merge_stack',
    ]);
  await userEvent.click(pill('By', 'Server'));
  await expect.poll(() => initiatorsOf(urls.at(-1))).toEqual(['none']);
  expect(location.search).toBe('?by=server');
});

test('By is read from the address, Clear filters resets it, and the API requests tab has no By row', async () => {
  history.replaceState(history.state, '', `${location.pathname}?by=you`);
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await expect
    .element(pill('By', 'You'))
    .toHaveAttribute('aria-checked', 'true');
  expect(initiatorsOf(urls[0])).toEqual(['user']);
  await userEvent.click(tab('API requests'));
  await expect
    .element(page.getByRole('radiogroup', { name: 'By' }))
    .not.toBeInTheDocument();
  expect(initiatorsOf(urls.at(-1))).toEqual([]);
  await userEvent.click(tab('Forge actions'));
  await userEvent.click(
    page.getByRole('button', { name: 'Clear filters' }).first(),
  );
  await expect
    .element(pill('By', 'Anyone'))
    .toHaveAttribute('aria-checked', 'true');
  expect(location.search).toBe('');
});

test('the phone Filters count includes By', async () => {
  await page.viewport(390, 844);
  twoEvents();
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  await userEvent.click(filtersButton());
  await userEvent.click(pill('By', 'Automation'));
  await expect.element(filtersButton()).toHaveTextContent('Filters (1)');
});

test('the live pill counts events newer than the ones shown', async () => {
  vi.useFakeTimers({ toFake: ['setInterval'] });
  try {
    window.fetch = (() => {
      const n = (window.fetch as unknown as { n?: number }).n ?? 0;
      void n;
      return Promise.resolve(new Response('{}'));
    }) as unknown as typeof fetch;
    let reads = 0;
    window.fetch = (() => {
      reads += 1;
      const events = reads === 1 ? [event(1)] : [event(1), event(2), event(3)];
      return Promise.resolve(
        new Response(JSON.stringify({ events, cut: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }) as unknown as typeof fetch;
    render(AuditLog);
    await expect
      .element(page.getByText('1 shown', { exact: false }))
      .toBeVisible();
    await vi.advanceTimersByTimeAsync(15_000);
    await expect.element(page.getByText('↑ 2 new events')).toBeVisible();
  } finally {
    vi.useRealTimers();
  }
});

test('Load older events reads with nextBefore', async () => {
  const urls = serve(
    { events: [event(5)], cut: false, nextBefore: 'tok1' },
    { events: [event(2)], cut: false },
  );
  render(AuditLog);
  await userEvent.click(
    page.getByRole('button', { name: 'Load older events' }),
  );
  await expect.poll(() => urls[1]).toContain('before=tok1');
});

// A first page with older events behind it, then a failing read.
function serveThenFail() {
  let n = 0;
  window.fetch = (() => {
    n += 1;
    return Promise.resolve(
      n === 1
        ? new Response(
            JSON.stringify({
              events: [event(5)],
              cut: false,
              nextBefore: 'tok1',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        : new Response(JSON.stringify({ error: 'try later' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          }),
    );
  }) as unknown as typeof fetch;
}

const loadOlder = () =>
  userEvent.click(page.getByRole('button', { name: 'Load older events' }));

test('a failed older read says why', async () => {
  serveThenFail();
  render(AuditLog);
  await loadOlder();
  await expect.element(page.getByText('try later')).toBeVisible();
});

test('a failed older read keeps the rows it already drew', async () => {
  serveThenFail();
  render(AuditLog);
  await loadOlder();
  await expect.element(page.getByText('try later')).toBeVisible();
  expect(rowTexts()).toHaveLength(1);
});

test('Any is pressed while no group is picked', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect
    .element(pill('Event', 'Any'))
    .toHaveAttribute('aria-pressed', 'true');
});

const pickCustom = () => userEvent.click(pill('When', 'Custom…'));

const paramOf = (url: string | undefined, name: string) =>
  new URL(url ?? '', 'http://x').searchParams.get(name);

test('Custom offers a From', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await expect.element(page.getByLabelText('From')).toBeVisible();
});

test('Custom offers a To', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await expect.element(page.getByLabelText('To')).toBeVisible();
});

test('a custom From is read in the saved timezone, as UTC', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('From'), '2026-12-01T08:00');
  await expect
    .poll(() => paramOf(urls.at(-1), 'since'))
    .toBe('2026-11-30T19:00:00.000Z');
});

test('a custom To is read in the saved timezone, as UTC', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('To'), '2026-12-02T09:30');
  await expect
    .poll(() => paramOf(urls.at(-1), 'until'))
    .toBe('2026-12-01T20:30:00.000Z');
});

test('a To alone leaves the start open', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('To'), '2026-12-02T09:30');
  await expect.poll(() => paramOf(urls.at(-1), 'until')).not.toBeNull();
  expect(paramOf(urls.at(-1), 'since')).toBeNull();
});

test('a From alone leaves the end open', async () => {
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('From'), '2026-12-01T08:00');
  await expect.poll(() => paramOf(urls.at(-1), 'since')).not.toBeNull();
  expect(paramOf(urls.at(-1), 'until')).toBeNull();
});

// A From typed, then a To before it.
async function reverseRange() {
  const urls = serve({ events: [event(1)], cut: false });
  render(AuditLog);
  await pickCustom();
  await userEvent.fill(page.getByLabelText('From'), '2026-12-03T08:00');
  const reads = urls.length;
  await userEvent.fill(page.getByLabelText('To'), '2026-12-02T09:30');
  return { urls, reads };
}

test('a range that ends before it starts says so', async () => {
  await reverseRange();
  await expect.element(page.getByText(/must come before/i)).toBeVisible();
});

test('a range that ends before it starts is not read', async () => {
  const { urls, reads } = await reverseRange();
  expect(urls).toHaveLength(reads);
});

test('a refused range empties the table', async () => {
  await reverseRange();
  await expect.element(page.getByText('No events match.')).toBeVisible();
});

test('changing another filter while the range is refused reads nothing', async () => {
  const { urls, reads } = await reverseRange();
  await userEvent.click(pill('Outcome', 'Warnings and errors'));
  expect(urls).toHaveLength(reads);
});

test('a refused range marks From and To as invalid', async () => {
  await reverseRange();
  await expect
    .element(page.getByLabelText('To'))
    .toHaveAttribute('aria-invalid', 'true');
});

test('says only the newest are shown while cut is true', async () => {
  serve({ events: [event(1)], cut: true });
  render(AuditLog);
  await expect
    .element(page.getByText(/Showing the newest 1 events/i))
    .toBeVisible();
});

test('asks to sign in when the server says 401', async () => {
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 401 }),
    )) as unknown as typeof fetch;
  render(AuditLog);
  await expect.element(page.getByText(/sign in/i)).toBeVisible();
});

test('shows the server error when the first read fails', async () => {
  window.fetch = (() =>
    Promise.resolve(
      new Response(JSON.stringify({ error: 'store down' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }),
    )) as unknown as typeof fetch;
  render(AuditLog);
  await expect.element(page.getByText('store down')).toBeVisible();
});

test('does not nest a second main inside the layout main', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(page.getByText('No events match.')).toBeVisible();
  expect(document.querySelectorAll('main')).toHaveLength(0);
});

// A row at 23:30 UTC is 12:30 the next day in Auckland (UTC+13 in December).
test('a row shows its time in the saved timezone', async () => {
  serve({
    events: [event(1, { at: '2026-12-01T23:30:15.000Z' })],
    cut: false,
  });
  render(AuditLog);
  await expect.element(page.getByText('Done')).toBeVisible();
  expect(rowTexts()[0]).toContain('12:30:15');
});

test('the table is captioned with the timezone its times are in', async () => {
  serve({ events: [event(1)], cut: false });
  render(AuditLog);
  await expect.element(page.getByText('Done')).toBeVisible();
  expect(document.querySelector('caption')?.textContent).toBe(
    'Times in Pacific/Auckland, newest first.',
  );
});

test('a custom range in the address is read in the saved timezone', async () => {
  history.replaceState(
    null,
    '',
    '?when=custom&from=2026-12-01T08:00&to=2026-12-02T09:30',
  );
  const urls = serve({ events: [event(1)], cut: false });
  render(AuditLog);
  await expect
    .poll(() => paramOf(urls.at(-1), 'since'))
    .toBe('2026-11-30T19:00:00.000Z');
  expect(paramOf(urls.at(-1), 'until')).toBe('2026-12-01T20:30:00.000Z');
});

test("with no timezone saved a custom range in the address is read in the browser's", async () => {
  setTimezoneSetting('');
  history.replaceState(
    null,
    '',
    '?when=custom&from=2026-12-01T08:00&to=2026-12-02T09:30',
  );
  const urls = serve({ events: [event(1)], cut: false });
  render(AuditLog);
  await expect.poll(() => urls.length).toBeGreaterThan(0);
  expect(paramOf(urls[0], 'since')).toBe(
    new Date('2026-12-01T08:00').toISOString(),
  );
  expect(paramOf(urls[0], 'until')).toBe(
    new Date('2026-12-02T09:30').toISOString(),
  );
});

test('with no timezone saved the caption and header never name one', async () => {
  setTimezoneSetting('');
  serve({ events: [event(1)], cut: false });
  render(AuditLog);
  await expect.element(page.getByText('Done')).toBeVisible();
  expect(document.querySelector('caption')?.textContent?.trim()).toBe(
    'Times in your timezone, newest first.',
  );
  expect(document.body.textContent).toMatch(
    /1 shown · newest first · times in your timezone \(UTC[+-]\d\d:\d\d\)/,
  );
});

// ---- the phone (#7074) ----

const cardTexts = () =>
  [...document.querySelectorAll('[data-testid="audit-card"]')].map(
    (c) => c.textContent ?? '',
  );
const filtersButton = () => page.getByRole('button', { name: /^Filters/ });
const sheetEl = () =>
  document.querySelector<HTMLDialogElement>('dialog#filter-sheet');
const showButton = () =>
  page.getByRole('button', { name: /^Show \d+ results?$/ });

test('the Event cell is a pill with an aria-hidden icon and a short label', async () => {
  twoEvents();
  render(AuditLog);
  await expect.element(page.getByText('Failed')).toBeVisible();
  const pills = [...document.querySelectorAll('tbody .event-pill')];
  expect(pills.map((p) => p.textContent?.trim())).toEqual(['Closed', 'Merged']);
  for (const p of pills) {
    expect(p.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(getComputedStyle(p).whiteSpace).toBe('nowrap');
  }
});

test('a phone gets one card per event and no table', async () => {
  await page.viewport(390, 844);
  twoEvents();
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  expect(document.querySelector('table')).toBeNull();
  for (const el of [document.documentElement, document.body]) {
    expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
  }
  expect(cardTexts()[0]).toContain('Closed');
  const card = document.querySelector('[data-testid="audit-card"]');
  expect(
    card?.querySelector('.event-pill svg')?.getAttribute('aria-hidden'),
  ).toBe('true');
});

test('the phone Filters button counts what is on, and the pills sit in the shared sheet', async () => {
  await page.viewport(390, 844);
  twoEvents();
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  await expect
    .poll(() => document.querySelector('#filters-button')?.textContent)
    .toBe('Filters');
  expect(sheetEl()?.open).toBe(false);
  await userEvent.click(filtersButton());
  expect(sheetEl()?.open).toBe(true);
  expect(sheetEl()?.querySelector('#filter-controls')).not.toBeNull();
  await userEvent.click(pill('Event', 'Merging'));
  await userEvent.click(pill('Outcome', 'Warnings and errors'));
  await expect.element(filtersButton()).toHaveTextContent('Filters (2)');
  await userEvent.click(showButton());
  await expect.poll(() => sheetEl()?.open).toBe(false);
  expect(sheetEl()?.querySelector('#filter-controls')).toBeNull();
});

test('a pick in the sheet reads at once and Close keeps it', async () => {
  await page.viewport(390, 844);
  const urls = twoEvents();
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  const reads = urls.length;
  await userEvent.click(filtersButton());
  await userEvent.click(pill('Event', 'Merging'));
  await expect.poll(() => urls.length).toBe(reads + 1);
  expect(subjectsOf(urls.at(-1))).toEqual(subjectsInGroup('Merging'));
  await userEvent.click(page.getByRole('button', { name: 'Close filters' }));
  await expect.poll(() => sheetEl()?.open).toBe(false);
  expect(urls.length).toBe(reads + 1);
  await expect.element(filtersButton()).toHaveTextContent('Filters (1)');
  expect(location.search).not.toBe('');
});

test('an Outcome picked in the sheet is in the address, and Show N results reads nothing more', async () => {
  await page.viewport(390, 844);
  const urls = twoEvents();
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  const reads = urls.length;
  await userEvent.click(filtersButton());
  await userEvent.click(pill('Outcome', 'Warnings and errors'));
  await expect.poll(() => location.search).toContain('outcome=warnings');
  await expect.poll(() => urls.length).toBe(reads + 1);
  await expect.element(filtersButton()).toHaveTextContent('Filters (1)');
  await userEvent.click(showButton());
  await expect.poll(() => sheetEl()?.open).toBe(false);
  expect(urls.length).toBe(reads + 1);
});

test('every tap target on a phone is at least 44px, with the sheet open too', async () => {
  await page.viewport(390, 844);
  twoEvents();
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  const small = () =>
    [
      ...document.querySelectorAll(
        'button:not(.sr-only), a[href], [role="tab"]',
      ),
    ]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const r = el.getBoundingClientRect();
        // A filter pill's hit area reaches 7px past its box (style.css).
        const extra = el.classList.contains('filter-pill') ? 14 : 0;
        return {
          name: (el.textContent ?? '').trim() || el.tagName,
          w: r.width,
          h: r.height + extra,
        };
      })
      .filter((t) => t.w < 43.5 || t.h < 43.5);
  expect(small()).toEqual([]);
  await userEvent.click(filtersButton());
  await expect
    .poll(() => document.querySelector('#filter-sheet-clear'))
    .not.toBeNull();
  await expect.poll(small).toEqual([]);
});

test('Show N results names what the filters leave and only closes the sheet', async () => {
  await page.viewport(390, 844);
  const urls = twoEvents();
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  await userEvent.click(filtersButton());
  await expect
    .element(page.getByRole('button', { name: 'Show 2 results' }))
    .toBeVisible();
  const reads = urls.length;
  await userEvent.click(page.getByRole('button', { name: 'Show 2 results' }));
  await expect.poll(() => sheetEl()?.open).toBe(false);
  expect(urls.length).toBe(reads);
});

test('Show results drops the count when the list is cut, since more exist', async () => {
  await page.viewport(390, 844);
  serve({
    events: [event(1), event(2, { severity: 'warn', subject: 'close' })],
    cut: true,
  });
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  await userEvent.click(filtersButton());
  await expect
    .element(page.getByRole('button', { name: 'Show results' }))
    .toBeVisible();
  expect(
    page.getByRole('button', { name: /^Show \d+ results?$/ }).elements(),
  ).toHaveLength(0);
});

test('Clear filters in the sheet foot resets the filters, and is disabled with none on', async () => {
  await page.viewport(390, 844);
  twoEvents();
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  await userEvent.click(filtersButton());
  const clear = document.querySelector<HTMLButtonElement>(
    '#filter-sheet-clear',
  );
  expect(clear?.disabled).toBe(true);
  await userEvent.click(pill('Outcome', 'Warnings and errors'));
  await expect.poll(() => clear?.disabled).toBe(false);
  await userEvent.click(
    page.getByRole('button', { name: 'Clear filters' }).last(),
  );
  await expect.poll(() => clear?.disabled).toBe(true);
  await expect
    .poll(() => document.querySelector('#filters-button')?.textContent)
    .toBe('Filters');
  expect(location.search).toBe('');
});

test('Escape closes the sheet and returns focus to the Filters button', async () => {
  await page.viewport(390, 844);
  twoEvents();
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  await userEvent.click(filtersButton());
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => sheetEl()?.open).toBe(false);
  expect(document.activeElement?.id).toBe('filters-button');
});

test('a desktop window has no Filters button', async () => {
  twoEvents();
  render(AuditLog);
  await expect.element(page.getByText('Failed')).toBeVisible();
  await expect
    .element(page.getByRole('button', { name: /^Filters/ }))
    .not.toBeInTheDocument();
});

// The longest labels the page can draw, one of each tone.
const longest = [
  'renovate_rebase',
  'auto_merge',
  'retarget',
  'rerun_branch_checks',
  'update_branch',
  'merge',
].map((subject, i) =>
  event(i + 1, {
    subject,
    ...(subject === 'retarget' ? { severity: 'warn' } : {}),
  }),
);

test('the longest labels fit one line, whole, on a phone', async () => {
  await page.viewport(390, 844);
  serve({ events: longest, cut: false });
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(longest.length);
  expect(
    [...document.querySelectorAll('.event-label')].map((l) =>
      l.textContent?.trim(),
    ),
  ).toContain('Renovate rebase requested');
  for (const el of document.querySelectorAll('.event-pill')) {
    expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
  }
  for (const label of document.querySelectorAll('.event-label')) {
    expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
  }
  for (const el of document.querySelectorAll('.event-pill, .pill, .time')) {
    const style = getComputedStyle(el);
    const pad =
      Number.parseFloat(style.paddingTop) +
      Number.parseFloat(style.paddingBottom) +
      Number.parseFloat(style.borderTopWidth) +
      Number.parseFloat(style.borderBottomWidth);
    const line = Number.parseFloat(style.lineHeight) || 20;
    expect(el.getBoundingClientRect().height).toBeLessThanOrEqual(
      line + pad + 1,
    );
  }
  const root = document.documentElement;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
});

test('a long API route is cut inside its card and stays in the title', async () => {
  await page.viewport(390, 844);
  history.replaceState(history.state, '', `${location.pathname}?tab=requests`);
  const route = '/api/v1/repos/{owner}/{repo}/pulls/{index}/merge';
  serve({
    events: [event(1, { type: 'request', subject: route, method: 'POST' })],
    cut: false,
  });
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(1);
  const card = document.querySelector('[data-testid="audit-card"]') as Element;
  const pill = card.querySelector('.event-pill') as HTMLElement;
  expect(pill.getAttribute('title')).toBe(route);
  expect(pill.getBoundingClientRect().right).toBeLessThanOrEqual(
    card.getBoundingClientRect().right,
  );
  expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth);
  for (const el of [document.documentElement, document.body]) {
    expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth);
  }
  const style = getComputedStyle(pill);
  const room = [
    style.lineHeight === 'normal' ? '20px' : style.lineHeight,
    style.paddingTop,
    style.paddingBottom,
    style.borderTopWidth,
    style.borderBottomWidth,
  ].reduce((sum, v) => sum + Number.parseFloat(v), 0);
  expect(pill.getBoundingClientRect().height).toBeLessThanOrEqual(room + 1);
});

// ---- the Target filter (#7570) ----

const repoOf = (url: string | undefined) =>
  new URL(url ?? '', 'http://x').searchParams.get('repo');
const target = () => page.getByRole('combobox', { name: 'Target' });

function serveTargets() {
  dashboardRead.data = {
    repos: [
      {
        forge: 'github',
        fullName: 'acme/docs',
        url: 'https://github.com/acme/docs',
      },
      {
        forge: 'github',
        fullName: 'acme/api',
        url: 'https://github.com/acme/api',
      },
    ],
  } as never;
  return serve({
    events: [
      event(1, { attrs: { repo: 'acme/widgets', number: '1' } }),
      event(2, { attrs: { repo: 'ACME/Docs', number: '2' } }),
    ],
    cut: false,
  });
}
afterEach(() => resetDashboardRead());

test('Target lists tracked repositories and those in the loaded events, once each', async () => {
  serveTargets();
  render(AuditLog);
  await expect
    .poll(
      () =>
        cardTexts().length +
        document.querySelectorAll('tbody tr:not(.day)').length,
    )
    .toBe(2);
  await userEvent.click(target());
  const names = () =>
    [...document.querySelectorAll('[role="option"]')].map((o) =>
      o.textContent?.trim(),
    );
  await expect.poll(names).toEqual(['acme/api', 'acme/docs', 'acme/widgets']);
});

test('choosing a listed repository sends repo, and the combobox shows it', async () => {
  const urls = serveTargets();
  render(AuditLog);
  await expect.poll(() => urls.length).toBe(1);
  expect(repoOf(urls[0])).toBeNull();
  await userEvent.click(target());
  await userEvent.click(page.getByRole('option', { name: 'acme/docs' }));
  await expect.poll(() => repoOf(urls.at(-1))).toBe('acme/docs');
  await expect.element(target()).toHaveValue('acme/docs');
  expect(location.search).toBe('?repo=acme%2Fdocs');
});

test('typing narrows the list but a partial name is never sent', async () => {
  const urls = serveTargets();
  render(AuditLog);
  await expect.poll(() => urls.length).toBe(1);
  await userEvent.click(target());
  await userEvent.keyboard('wid');
  const names = () =>
    [...document.querySelectorAll('[role="option"]')].map((o) =>
      o.textContent?.trim(),
    );
  await expect.poll(names).toEqual(['acme/widgets']);
  await userEvent.keyboard('{Escape}');
  await userEvent.click(page.getByRole('heading', { name: 'Audit log' }));
  expect(urls.length).toBe(1);
  await expect.element(target()).toHaveValue('');
});

test('the keyboard picks a repository: arrows and Enter', async () => {
  const urls = serveTargets();
  render(AuditLog);
  await expect.poll(() => urls.length).toBe(1);
  await userEvent.click(target());
  await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');
  await expect.poll(() => repoOf(urls.at(-1))).toBe('acme/docs');
});

test('the option the arrows highlight is the selected one', async () => {
  serveTargets();
  render(AuditLog);
  await userEvent.click(target());
  await userEvent.keyboard('{ArrowDown}{ArrowDown}');
  const active = document.getElementById(
    target().element().getAttribute('aria-activedescendant') ?? '',
  );
  expect(active?.textContent?.trim()).toBe('acme/docs');
  const selected = [...document.querySelectorAll('[role="option"]')].filter(
    (o) => o.getAttribute('aria-selected') === 'true',
  );
  expect(selected).toEqual([active]);
});

test('with no match the listbox is hidden and the message sits outside it', async () => {
  serveTargets();
  render(AuditLog);
  await userEvent.click(target());
  await userEvent.keyboard('zzz');
  const list = document.getElementById(
    target().element().getAttribute('aria-controls') ?? '',
  );
  expect(list?.hidden).toBe(true);
  expect(list?.children.length).toBe(0);
  expect(target().element().getAttribute('aria-expanded')).toBe('false');
  const status = list?.parentElement?.querySelector('[role="status"]');
  expect(status?.textContent?.trim()).toBe('No repository matches');
  expect(status && list?.contains(status)).toBe(false);
  await expect.element(page.getByText('No repository matches')).toBeVisible();
});

test('reopening with a chosen repository marks it selected', async () => {
  serveTargets();
  render(AuditLog);
  await userEvent.click(target());
  await userEvent.click(page.getByRole('option', { name: 'acme/docs' }));
  await userEvent.click(target());
  await expect
    .element(page.getByRole('option', { name: 'acme/docs' }))
    .toHaveAttribute('aria-selected', 'true');
});

test('Target never offers a #number', async () => {
  serveTargets();
  render(AuditLog);
  await userEvent.click(target());
  await userEvent.keyboard('#1');
  expect(document.querySelectorAll('[role="option"]').length).toBe(0);
});

test('the repository is read from the address, cleared by its x and by Clear filters', async () => {
  history.replaceState(
    history.state,
    '',
    `${location.pathname}?repo=acme%2Fdocs`,
  );
  const urls = serveTargets();
  render(AuditLog);
  await expect.element(target()).toHaveValue('acme/docs');
  expect(repoOf(urls[0])).toBe('acme/docs');
  await userEvent.click(page.getByRole('button', { name: 'Clear Target' }));
  await expect.poll(() => repoOf(urls.at(-1))).toBeNull();
  await userEvent.click(target());
  await userEvent.click(page.getByRole('option', { name: 'acme/api' }));
  await expect.poll(() => repoOf(urls.at(-1))).toBe('acme/api');
  await userEvent.click(
    page.getByRole('button', { name: 'Clear filters' }).first(),
  );
  await expect.element(target()).toHaveValue('');
  expect(location.search).toBe('');
});

test('the API requests tab has its own Target, kept as r_repo', async () => {
  history.replaceState(history.state, '', `${location.pathname}?tab=requests`);
  const urls = serveTargets();
  render(AuditLog);
  await expect.poll(() => urls.length).toBe(1);
  await userEvent.click(target());
  await userEvent.click(page.getByRole('option', { name: 'acme/api' }));
  await expect.poll(() => repoOf(urls.at(-1))).toBe('acme/api');
  expect(location.search).toBe('?tab=requests&r_repo=acme%2Fapi');
  await userEvent.click(tab('Forge actions'));
  await expect.element(target()).toHaveValue('');
});

test('typing and leaving sends nothing, then ArrowDown and Enter send the repository', async () => {
  const urls = serve({ events: [event(1), event(2)], cut: false });
  render(AuditLog);
  await expect.poll(() => urls.length).toBe(1);
  const field = () => target().element() as HTMLInputElement;
  await expect.element(target()).toBeVisible();
  field().focus();
  await userEvent.keyboard('wid');
  await userEvent.keyboard('{Escape}');
  await userEvent.keyboard('{Tab}');
  expect(urls.every((u) => repoOf(u) === null)).toBe(true);
  field().focus();
  await userEvent.keyboard('{ArrowDown}');
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => repoOf(urls.at(-1))).toBe('acme/widgets');
  await expect.element(target()).toHaveValue('acme/widgets');
  expect(location.search).toContain('repo=');
});

test('an r_repo in the address fills Target on the API requests tab and is read', async () => {
  history.replaceState(
    history.state,
    '',
    `${location.pathname}?tab=requests&r_repo=acme%2Fapi`,
  );
  const urls = serveTargets();
  render(AuditLog);
  await expect.element(target()).toHaveValue('acme/api');
  expect(repoOf(urls[0])).toBe('acme/api');
});

test('on a phone the Filters count includes Target and the list sits in the sheet', async () => {
  await page.viewport(390, 844);
  serveTargets();
  render(AuditLog);
  await expect.poll(() => cardTexts().length).toBe(2);
  await userEvent.click(filtersButton());
  await userEvent.click(target());
  const list = document.querySelector('[role="listbox"]') as HTMLElement;
  expect(getComputedStyle(list).position).toBe('static');
  await userEvent.click(page.getByRole('option', { name: 'acme/docs' }));
  await expect.element(filtersButton()).toHaveTextContent('Filters (1)');
});

// ---- the filters narrow each other ----

const lists = (over: Record<string, [string, number][]> = {}) => {
  const f = (k: string) =>
    (over[k] ?? []).map(([value, count]) => ({ value, count }));
  return {
    severity: f('severity'),
    subject: f('subject'),
    initiator: f('initiator'),
    repo: f('repo'),
    window: f('window'),
  };
};
// 40 events, 10 of them warnings or errors, 6 of those Merging.
const narrowed = () =>
  lists({
    severity: [
      ['info', 30],
      ['warn', 8],
      ['error', 2],
    ],
    subject: [
      [subjectsInGroup('Merging')[0] ?? '', 6],
      ['bogus', 11],
    ],
    initiator: [
      ['user', 5],
      ['auto_merge', 4],
      ['none', 1],
    ],
    repo: [
      ['acme/shop', 7],
      ['acme/billing', 2],
      ['acme/docs', 0],
    ],
    window: [
      ['1h', 2],
      ['24h', 10],
      ['7d', 10],
    ],
  });
// A pill whose count is not known to the test: the words, then a count.
const pick = (group: string, name: string) => {
  const several = group === 'Event';
  return page
    .getByRole(several ? 'group' : 'radiogroup', { name: group })
    .getByRole(several ? 'button' : 'radio', {
      name: new RegExp(`^${name}( \\d+| matches nothing)?$`),
    });
};
const paramsOf = (url: string | undefined) =>
  new URL(url ?? '', 'http://x').searchParams;
const countOf = (group: string, name: string) =>
  page
    .getByRole(name === 'Event' ? 'group' : 'radiogroup', { name })
    .getByRole(name === 'Event' ? 'button' : 'radio', {
      name: new RegExp(`^${group}`),
    });

test('Outcome, Event, By and When each show their count', async () => {
  facetsBody = narrowed();
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(pill('Outcome', 'Any')).toBeVisible();
  await expect.element(pill('Outcome', 'Warnings and errors 10')).toBeVisible();
  await expect.element(pill('Event', 'Merging 6')).toBeVisible();
  await expect.element(pill('Event', 'Any')).toBeVisible();
  await expect.element(pill('By', 'Anyone')).toBeVisible();
  await expect.element(pill('By', 'You 5')).toBeVisible();
  await expect.element(pill('By', 'Automation 4')).toBeVisible();
  await expect.element(pill('When', 'Last hour 2')).toBeVisible();
  await expect.element(pill('When', 'Last 7 days 10')).toBeVisible();
});

test('the counts follow the other filters and a zero choice stays pressable', async () => {
  facetsBody = (url: string) =>
    new URL(url, 'http://x').searchParams.get('minSeverity') === 'warn'
      ? lists({
          severity: [
            ['warn', 8],
            ['error', 2],
          ],
          subject: [['merge', 6]],
        })
      : lists({
          severity: [
            ['info', 30],
            ['warn', 8],
            ['error', 2],
          ],
          subject: [
            ['merge', 6],
            ['close', 3],
          ],
        });
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await expect
    .element(pick('Outcome', 'Warnings and errors'))
    .toMatchTextContent(/10$/);
  await expect.element(pick('Outcome', 'Any')).toMatchTextContent(/^Any\s*$/);
  await userEvent.click(pick('Outcome', 'Warnings and errors'));
  const none = pick('Event', 'Close and reopen');
  await expect.element(none).toHaveAttribute('data-no-match', 'true');
  await expect
    .element(none)
    .toHaveAttribute('title', 'Nothing matches with the other filters');
  await userEvent.click(none);
  // The pointer still rests on the pill; Playwright's name lookup reads its hover-only reason text.
  await userEvent.unhover(page.getByRole('heading', { level: 1 }));
  await expect.element(none).toHaveAttribute('aria-pressed', 'true');
  await expect.element(none).toMatchTextContent(/matches nothing/);
  expect(urls.some((u) => paramOf(u, 'minSeverity') === 'warn')).toBe(true);
});

test('Custom shows no count', async () => {
  facetsBody = narrowed();
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(pill('When', 'Last hour 2')).toBeVisible();
  expect(pill('When', 'Custom…').element().textContent?.trim()).toBe('Custom…');
});

test('the counts are asked with the filters on and no page cursor', async () => {
  facetsBody = narrowed();
  serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(pick('Outcome', 'Warnings and errors'));
  await userEvent.click(pick('Event', 'Merging'));
  await expect
    .poll(() => paramsOf(facetUrls.at(-1)).get('minSeverity'))
    .toBe('warn');
  const q = paramsOf(facetUrls.at(-1));
  expect(q.get('type')).toBe('forge_call');
  expect(q.getAll('subject')).toEqual(subjectsInGroup('Merging'));
  expect(q.has('before')).toBe(false);
});

test('a choice that matches nothing is dimmed, titled, and still pressable', async () => {
  facetsBody = narrowed();
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  const none = pick('Event', 'Close and reopen');
  await expect.element(none).toBeVisible();
  await expect.element(none).toHaveAttribute('data-no-match', 'true');
  await expect
    .element(none)
    .toHaveAttribute('title', 'Nothing matches with the other filters');
  await userEvent.click(none);
  // The pointer still rests on the pill; Playwright's name lookup reads its hover-only reason text.
  await userEvent.unhover(page.getByRole('heading', { level: 1 }));
  await expect.element(none).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() => subjectsOf(urls.at(-1)))
    .toEqual(subjectsInGroup('Close and reopen'));
});

test('a chosen value the others rule out stays pressed and says so', async () => {
  facetsBody = narrowed();
  serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(pick('Event', 'Close and reopen'));
  // The pointer still rests on the pill; Playwright's name lookup reads its hover-only reason text.
  await userEvent.unhover(page.getByRole('heading', { level: 1 }));
  const chosen = pick('Event', 'Close and reopen');
  await expect.element(chosen).toHaveAttribute('aria-pressed', 'true');
  await expect.element(chosen).toHaveAttribute('data-no-match', 'true');
  await expect
    .poll(() => chosen.element().textContent)
    .toContain('matches nothing');
  await expect
    .poll(() => /\b0\b/.test(chosen.element().textContent ?? ''))
    .toBe(false);
});

test('a choice with events carries no dimming', async () => {
  facetsBody = narrowed();
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(pill('Event', 'Merging 6')).toBeVisible();
  expect(
    pill('Event', 'Merging 6').element().hasAttribute('data-no-match'),
  ).toBe(false);
});

test('Any, Event Any and Anyone carry no count, as All does on every page (#8337)', async () => {
  facetsBody = narrowed();
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(pill('Event', 'Merging 6')).toBeVisible();
  for (const [group, name] of [
    ['Outcome', 'Any'],
    ['Event', 'Any'],
    ['By', 'Anyone'],
  ])
    expect(
      pill(group, name).element().querySelector('.filter-pill-count'),
    ).toBeNull();
});

test('no 0s while nothing is counted yet (#8337)', async () => {
  facetsBody = lists();
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.poll(() => facetUrls.length).toBeGreaterThan(0);
  await expect.element(pill('Event', 'Merging')).toBeVisible();
  // Let the answer land before looking for what it might draw.
  await new Promise((r) => setTimeout(r, 100));
  expect(document.querySelector('.filter-pill-count')).toBeNull();
  expect(document.querySelector('[data-no-match]')).toBeNull();
});

test('without counts the pills are as they were', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.element(pill('Event', 'Merging')).toBeVisible();
  expect(document.querySelector('.filter-pill-count')).toBeNull();
  expect(document.querySelector('[data-no-match]')).toBeNull();
});

test('the old counts stay on screen while new ones load', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  facetsBody = narrowed();
  const urls = serve({ events: [], cut: false });
  const answer = window.fetch;
  render(AuditLog);
  await expect.element(pill('Event', 'Merging 6')).toBeVisible();
  window.fetch = ((url: string) =>
    url.includes('/facets')
      ? gate.then(() => answer(url))
      : answer(url)) as typeof fetch;
  await userEvent.click(pick('Outcome', 'Warnings and errors'));
  await expect.poll(() => urls.length).toBeGreaterThan(1);
  await expect.element(pill('Event', 'Merging 6')).toBeVisible();
  release();
});

test('counts that cannot be read leave the pills plain', async () => {
  serve({ events: [], cut: false });
  render(AuditLog);
  await expect.poll(() => facetUrls.length).toBeGreaterThan(0);
  await expect.element(pill('Outcome', 'Any')).toBeVisible();
  expect(document.querySelector('.filter-pill-count')).toBeNull();
});

test('API requests are counted by level and send no initiator', async () => {
  facetsBody = lists({
    severity: [
      ['info', 20],
      ['warn', 3],
      ['error', 1],
    ],
  });
  serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(tab('API requests'));
  await expect.element(pill('Outcome', 'Errors only 1')).toBeVisible();
  await expect.element(pill('Outcome', 'Warnings and errors 4')).toBeVisible();
  const q = paramsOf(facetUrls.at(-1));
  expect(q.get('type')).toBe('request');
  expect(q.has('initiator')).toBe(false);
});

test('Target lists what has events with a count, and says how many it left out', async () => {
  facetsBody = narrowed();
  serveTargets();
  render(AuditLog);
  await userEvent.click(target());
  const list = page.getByRole('listbox', { name: 'Target' });
  await expect
    .element(list.getByRole('option', { name: /acme\/shop\s*7/ }))
    .toBeVisible();
  await expect
    .element(list.getByRole('option', { name: /acme\/billing\s*2/ }))
    .toBeVisible();
  await expect
    .element(list.getByRole('option', { name: /acme\/docs/ }))
    .not.toBeInTheDocument();
  await expect
    .element(
      list.getByText('3 more repositories have nothing with the other filters'),
    )
    .toBeVisible();
  expect(list.getByRole('option').elements()).toHaveLength(2);
});

test('the line about left-out repositories is not an option', async () => {
  facetsBody = narrowed();
  serveTargets();
  render(AuditLog);
  await userEvent.click(target());
  await expect
    .poll(() => document.querySelector('li.more')?.textContent?.trim())
    .toContain('3 more repositories have nothing with the other filters');
  expect(document.querySelector('li.more')?.getAttribute('role')).toBe(
    'presentation',
  );
});

test('a chosen repository the others rule out stays listed and says so', async () => {
  facetsBody = narrowed();
  serveTargets();
  history.replaceState(history.state, '', '?repo=acme%2Fdocs');
  render(AuditLog);
  await expect.element(target()).toHaveValue('acme/docs');
  await expect
    .poll(() => document.querySelector('.ruled-out')?.textContent)
    .toBe('matches nothing');
  await userEvent.click(target());
  await expect
    .element(page.getByRole('option', { name: /acme\/docs\s*matches nothing/ }))
    .toBeVisible();
});

test('a chosen repository typed in another case is matched, not ruled out', async () => {
  facetsBody = narrowed();
  serveTargets();
  history.replaceState(history.state, '', '?repo=Acme%2FShop');
  render(AuditLog);
  await expect.element(target()).toHaveValue('Acme/Shop');
  await expect.poll(() => facetUrls.length).toBeGreaterThan(0);
  expect(document.querySelector('.ruled-out')).toBeNull();
});

test('a chosen When that matches nothing says so instead of 0', async () => {
  facetsBody = {
    ...narrowed(),
    window: [
      { value: '1h', count: 0 },
      { value: '24h', count: 10 },
      { value: '7d', count: 10 },
    ],
  };
  serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(pick('When', 'Last hour'));
  // The pointer still rests on the pill; Playwright's name lookup reads its hover-only reason text.
  await userEvent.unhover(page.getByRole('heading', { level: 1 }));
  const chosen = pick('When', 'Last hour');
  await expect.element(chosen).toHaveAttribute('aria-checked', 'true');
  await expect.element(chosen).toHaveAttribute('data-no-match', 'true');
  await expect
    .poll(() => chosen.element().textContent)
    .toContain('matches nothing');
  await expect
    .poll(() => /\b0\b/.test(chosen.element().textContent ?? ''))
    .toBe(false);
});

test('typing the name of a left-out repository says why it is not listed', async () => {
  facetsBody = narrowed();
  serveTargets();
  render(AuditLog);
  await userEvent.fill(target(), 'docs');
  await expect
    .element(page.getByText('acme/docs has nothing with the other filters'))
    .toBeVisible();
});

test('typing a name nothing has still says no repository matches', async () => {
  facetsBody = narrowed();
  serveTargets();
  render(AuditLog);
  await userEvent.fill(target(), 'zzz');
  await expect.element(page.getByText('No repository matches')).toBeVisible();
});

test('the sheet counts follow the filters as they change', async () => {
  await page.viewport(390, 844);
  facetsBody = (url: string) =>
    paramsOf(url).get('minSeverity') === 'warn'
      ? lists({ severity: [['warn', 6]], subject: [['merge', 6]] })
      : narrowed();
  const urls = serve({ events: [], cut: false });
  render(AuditLog);
  await userEvent.click(filtersButton());
  await expect.element(pill('Outcome', 'Any')).toBeVisible();
  await userEvent.click(pick('Outcome', 'Warnings and errors'));
  await expect.element(pill('Outcome', 'Warnings and errors 6')).toBeVisible();
  expect(paramsOf(facetUrls.at(-1)).get('minSeverity')).toBe('warn');
});

test('the sheet Target lists with counts and the left-out line', async () => {
  await page.viewport(390, 844);
  facetsBody = narrowed();
  serveTargets();
  render(AuditLog);
  await userEvent.click(filtersButton());
  await userEvent.click(page.getByRole('combobox', { name: 'Target' }));
  await expect
    .element(
      page.getByText('3 more repositories have nothing with the other filters'),
    )
    .toBeVisible();
});

test('an unknown severity is a neutral pill that keeps a phone row inside the page', async () => {
  await page.viewport(390, 844);
  const long = 'x'.repeat(60);
  serve({ events: [event(1, { severity: long })], cut: false });
  render(AuditLog);
  await expect.element(page.getByTitle(long)).toBeVisible();
  const root = document.documentElement;
  const pillEl = document.querySelector('.pill.tone-neutral') as HTMLElement;
  // The tag glyph, not just any path: the other shapes draw other outlines.
  const paths = pillEl.querySelectorAll('svg path');
  expect(paths).toHaveLength(1);
  expect(paths[0].getAttribute('d')).toBe(
    'M2.5 8.5V3a.5.5 0 0 1 .5-.5h5.5l5 5-5.5 5.5z',
  );
  // The table scrolls inside its card, so the page width proves nothing. The
  // pill itself stops at 12rem and its text is what gets cut.
  const rem = Number.parseFloat(getComputedStyle(root).fontSize);
  expect(pillEl.getBoundingClientRect().width).toBeLessThanOrEqual(
    12 * rem + 0.5,
  );
  const text = pillEl.querySelector('.pill-text') as HTMLElement;
  expect(text.scrollWidth).toBeGreaterThan(text.clientWidth);
  expect(getComputedStyle(text).textOverflow).toBe('ellipsis');
});
