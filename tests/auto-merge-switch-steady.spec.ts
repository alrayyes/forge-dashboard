import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { fullDashboard, fullPullRequest } from './server-fields-helper';
import { test } from './server-fixture';
import { settle } from './settle-helper';

// #6508: switching auto-merge on or off changed the row more than once. The
// switch went busy, the stream's snapshot redrew the row, the 204 drew it again
// and a forced re-read drew it a third time (#6464). Off, a "Cancelling" pill
// took the switch's place. The row now changes once: the switch moves to its
// target at once and stays busy (aria-busy, aria-disabled, focusable) until
// the server has answered, and nothing else on the row moves. The server
// publishes the row on the stream before it answers 204 (#6450), so both
// orders of the two are covered.

const now = new Date().toISOString();

const ARMED = {
  autoMergeEnabled: true,
  ci: 'pending',
  mergeStatus: 'blocked',
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for checks to finish.',
  },
  allowedActions: [
    {
      action: 'merge',
      blocked: { code: 'checks_pending', message: 'Waiting for CI to finish' },
    },
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
};

const IDLE = {
  autoMergeEnabled: false,
  ci: 'pending',
  mergeStatus: 'blocked',
  allowedActions: [
    {
      action: 'merge',
      blocked: { code: 'checks_pending', message: 'Waiting for CI to finish' },
    },
    { action: 'close' },
    { action: 'auto_merge' },
  ],
};

function makePR(overrides: Record<string, unknown>) {
  return fullPullRequest({
    forge: 'forgejo',
    repo: 'alrayyes/dotfiles',
    number: 42,
    title: 'Add structured logging',
    url: 'https://example.com/42',
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: now,
    updatedAt: now,
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    ...overrides,
  } as { ci: string });
}

const body = (pr: unknown) =>
  dashboardBody({
    ...fullDashboard([pr as { ci: string }]),
    forges: [forgeHealth('forgejo')],
  });

type Box = { x: number; y: number; width: number; height: number };
type Step = { state: string; chip: string; line: string };
type Trace = { steps: Step[]; boxes: Box[]; nodes: number };

// Watches the first row, and writes down what it shows each time it changes:
// the switch (on or off, busy or not), any chip or line on the row, and the
// switch's box. Consecutive repeats are one step.
async function watchRow(page: Page) {
  await page.evaluate(() => {
    const row = document.querySelector('#pr-rows .row') as HTMLElement;
    const trace: Trace = { steps: [], boxes: [], nodes: 0 };
    const seen = new WeakSet<Element>();
    const read = () => {
      const toggle = row.querySelector<HTMLElement>('[role="switch"]');
      if (toggle && !seen.has(toggle)) {
        seen.add(toggle);
        trace.nodes++;
      }
      const state = toggle
        ? `${toggle.getAttribute('aria-checked') === 'true' ? 'on' : 'off'}${
            toggle.getAttribute('aria-busy') === 'true' ? ' busy' : ''
          }`
        : 'none';
      const chip = (row.querySelector('.wait-chip')?.textContent ?? '').trim();
      const line = (
        row.querySelector('.row-feedback')?.textContent ?? ''
      ).trim();
      const last = trace.steps[trace.steps.length - 1];
      if (
        last &&
        last.state === state &&
        last.chip === chip &&
        last.line === line
      )
        return;
      trace.steps.push({ state, chip, line });
      const r = toggle?.getBoundingClientRect();
      trace.boxes.push(
        r
          ? { x: r.x, y: r.y, width: r.width, height: r.height }
          : { x: 0, y: 0, width: 0, height: 0 },
      );
    };
    (window as unknown as { __trace: Trace }).__trace = trace;
    read();
    new MutationObserver(read).observe(row, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  });
}

const traceOf = (page: Page) =>
  page.evaluate(() => (window as unknown as { __trace: Trace }).__trace);

type Case = {
  name: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  endpoint: string;
  sequence: string[];
};

const cases: Case[] = [
  {
    name: 'on',
    before: IDLE,
    after: ARMED,
    endpoint: '/api/v1/pull-requests/auto-merge',
    sequence: ['off', 'on busy', 'on'],
  },
  {
    name: 'off',
    before: ARMED,
    after: IDLE,
    endpoint: '/api/v1/pull-requests/auto-merge/cancel',
    sequence: ['on', 'off busy', 'off'],
  },
];

async function serve(page: Page, c: Case, status = 204) {
  let current = makePR(c.before);
  let pushed = false;
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let streamUp: () => void = () => {};
  const listening = new Promise<void>((r) => {
    streamUp = r;
  });
  let streamOpen = false;
  const refreshes: string[] = [];
  const posted: unknown[] = [];
  let answered: () => void = () => {};
  const asked = new Promise<void>((r) => {
    answered = r;
  });

  await page.route('**/api/v1/dashboard/stream*', async (route: Route) => {
    if (pushed) return route.fulfill({ status: 404, json: { error: 'done' } });
    streamOpen = true;
    streamUp();
    await gate;
    pushed = true;
    return route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: `data: ${JSON.stringify(body(makePR(c.after)))}\n\n`,
    });
  });
  await page.route('**/api/v1/dashboard*', (route: Route) => {
    if (route.request().url().includes('/dashboard/stream'))
      return route.fallback();
    if (route.request().url().includes('/dashboard/refresh'))
      refreshes.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body(current)),
    });
  });
  const reply: { go: () => void } = { go: () => {} };
  const held = new Promise<void>((r) => {
    reply.go = r;
  });
  await page.route(`**${c.endpoint}`, async (route: Route) => {
    posted.push(route.request().postDataJSON());
    answered();
    await held;
    if (status !== 204)
      return route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'forge unavailable',
          message: 'The forge did not answer.',
        }),
      });
    current = makePR(c.after);
    return route.fulfill({ status: 204 });
  });
  return {
    posted,
    refreshes,
    asked,
    listening,
    isStreamOpen: () => streamOpen,
    // The stream's message for the new state.
    pushStream: async () => {
      release();
      await expect.poll(() => pushed).toBe(true);
    },
    // The server's 204.
    answer: () => reply.go(),
  };
}

const widths = [390, 768, 1280];

for (const c of cases) {
  for (const order of ['stream then 204', '204 then stream'] as const) {
    test(`switching auto-merge ${c.name}: the row changes once, ${order}`, async ({
      page,
    }) => {
      const server = await serve(page, c);
      await page.goto('/pull-requests.html');
      const row = page.locator('#pr-rows .row').first();
      const toggle = row.getByRole('switch', { name: 'Auto-merge' });
      await expect(toggle).toBeVisible();
      await server.listening;
      await watchRow(page);
      const before = await toggle.boundingBox();

      await toggle.focus();
      await page.keyboard.press('Enter');
      await server.asked;
      // Pending: the knob is at its target, the switch says it is busy and
      // stays focusable. More presses send nothing.
      await expect(toggle).toHaveAttribute('aria-busy', 'true');
      await expect(toggle).toHaveAttribute('aria-disabled', 'true');
      await expect(toggle).toHaveAttribute(
        'aria-checked',
        c.name === 'on' ? 'true' : 'false',
      );
      await expect(toggle).not.toHaveAttribute('disabled', /.*/);
      await expect(toggle).toBeFocused();
      await page.keyboard.press('Enter');
      await toggle.click({ force: true });
      const during = await toggle.boundingBox();

      if (order === 'stream then 204') {
        await server.pushStream();
        await settle(page);
        // The stream's message doesn't settle the switch: the 204 does.
        await expect(toggle).toHaveAttribute('aria-busy', 'true');
        server.answer();
      } else {
        server.answer();
        await expect(toggle).not.toHaveAttribute('aria-busy', 'true');
        await server.pushStream();
      }
      await settle(page);
      await settle(page);

      const trace = await traceOf(page);
      const states = trace.steps.map((s) => s.state);
      expect(states, JSON.stringify(trace.steps)).toEqual(c.sequence);
      // No pill, no line: nothing but the switch says it.
      expect(trace.steps.map((s) => s.chip)).toEqual(c.sequence.map(() => ''));
      expect(trace.steps.map((s) => s.line)).toEqual(c.sequence.map(() => ''));
      expect(trace.nodes, 'one switch element throughout').toBe(1);
      expect(server.posted).toHaveLength(1);
      expect(server.refreshes, 'no forced re-read after the 204').toEqual([]);

      await expect(toggle).toHaveAttribute(
        'aria-checked',
        c.name === 'on' ? 'true' : 'false',
      );
      await expect(toggle).not.toHaveAttribute('aria-busy', 'true');
      await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');
      const after = await toggle.boundingBox();
      expect(during).toEqual(before);
      expect(after).toEqual(before);
      // Said once, through the page's own live region.
      await expect(page.locator('#feedback-live')).not.toHaveText('');
    });
  }

  test(`a refused switch ${c.name} returns the switch to where it was`, async ({
    page,
  }) => {
    const server = await serve(page, c, 502);
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    const toggle = row.getByRole('switch', { name: 'Auto-merge' });
    await expect(toggle).toBeVisible();
    await watchRow(page);
    const was = c.name === 'on' ? 'false' : 'true';

    await toggle.focus();
    await page.keyboard.press('Enter');
    await server.asked;
    await expect(toggle).toHaveAttribute('aria-busy', 'true');
    server.answer();

    await expect(toggle).not.toHaveAttribute('aria-busy', 'true');
    await expect(toggle).toHaveAttribute('aria-checked', was);
    await expect(toggle).toBeFocused();
    await expect(page.locator('#feedback-toasts')).not.toBeEmpty();
    const trace = await traceOf(page);
    expect(trace.steps.map((s) => s.chip)).toEqual(trace.steps.map(() => ''));
  });
}

for (const width of widths) {
  test(`axe finds nothing on a busy and a settled switch at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const server = await serve(page, cases[0]);
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    const toggle = row.getByRole('switch', { name: 'Auto-merge' });
    await toggle.click();
    await server.asked;
    await expect(toggle).toHaveAttribute('aria-busy', 'true');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    server.answer();
    await expect(toggle).not.toHaveAttribute('aria-busy', 'true');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}
