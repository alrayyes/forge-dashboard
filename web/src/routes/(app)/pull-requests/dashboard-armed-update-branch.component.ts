import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { detailsCache } from '#lib/data/details-cache.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { AXE_TAGS } from '#lib/dialogs/dialog-axe.js';
import { dashboardBody } from '../../../../../tests/dashboard-body-helper';
import fixture from '../../../../../tests/generated/behind-status.json';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import PullRequests from './+page.svelte';

// An armed row that is behind offers Update branch as an ordinary button
// beside the Auto-merge switch (#6360, #6370). It used to be
// the "Auto-merge on" chip's label (#4942), which on a touch screen only said
// the toggle's state a second time. The row stays as tall as a plain one
// (#4784) and the title keeps its floor (#4795). The real Pull requests page
// is mounted over a stand-in server, with the app's styles. Moved whole from
// tests/armed-update-branch-one-line.spec.ts (#5931).

const table = generated as { forges: Record<string, object> };

// `forge-health-helper` imports Playwright, so the entry is built here.
const GITHUB = {
  forge: 'github',
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges.github },
};

const base = fixture.pullRequests.notStrict as Record<string, unknown>;

const LABELS = [
  { name: 'bug', color: 'd73a4a' },
  { name: 'Refs #4784', color: 'ededed' },
];

const PLAIN = {
  ...base,
  labels: LABELS,
  number: 1,
  title: 'Plain',
  ci: 'success',
  autoMergeEnabled: false,
  autoMerge: null,
  behind: false,
  allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
};

// Behind, armed, and the checks still running.
const ARMED = {
  ...base,
  labels: LABELS,
  number: 2,
  title: 'Armed and behind',
  ci: 'running',
  checks: { ...(base.checks as object), passed: 23, running: 3 },
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for the checks to finish.',
  },
};

// Behind and armed, but Update branch is listed blocked, so it is locked.
const LOCKED = {
  ...ARMED,
  allowedActions: [
    { action: 'merge' },
    { action: 'close' },
    {
      action: 'update_branch',
      blocked: {
        code: 'checks_pending',
        message: 'Wait for the runs to start',
      },
    },
    { action: 'cancel_auto_merge' },
  ],
};

// Every armed, behind row with Update branch listed draws it, whatever the
// auto-merge waits for or says (#6370). The server marks it primary and names
// it in the status where a strict base holds Merge back.
const STRICT_PRIMARY = {
  allowedActions: [
    { action: 'merge', blocked: { code: 'behind', message: 'Behind' } },
    { action: 'close' },
    { action: 'update_branch', primary: true },
    { action: 'cancel_auto_merge' },
  ],
  mergeStatus: 'blocked',
  status: {
    code: 'behind',
    message: 'Behind the base branch',
    action: 'update_branch',
  },
};

const armedOn = (
  state: string,
  code: string,
  extra: Record<string, unknown> = {},
) => ({
  ...ARMED,
  ...extra,
  autoMerge: { state, code, message: 'Waiting.' },
});

const WAITS = [
  ['a strict base', armedOn('waiting', 'behind'), 0],
  [
    'a strict base with Update branch primary',
    armedOn('waiting', 'behind', STRICT_PRIMARY),
    0,
  ],
  ['a parent', armedOn('waiting', 'stacked'), 0],
  ['a review', armedOn('waiting', 'review_required'), 0],
  ['a rate limit', armedOn('waiting', 'rate_limited'), 0],
  ['a stopped auto-merge', armedOn('stopped', 'merge_refused'), 0, 'full'],
  ['a merge under way', armedOn('waiting', ''), 1],
] as const;

// A bot pull request lists its own rebase and no Update branch (#6380).
const BOTS = [
  ['Dependabot: Rebase', 'dependabot', 'bot-rebase'],
  ['Renovate: Rebase', 'renovate', 'bot-rebase'],
] as const;

const botPr = (bot: string, blocked?: { code: string; message: string }) => ({
  ...ARMED,
  allowedActions: [
    { action: 'merge' },
    { action: 'close' },
    { action: 'bot_rebase', ...(blocked ? { blocked } : { primary: true }) },
    ...(bot === 'dependabot' ? [{ action: 'bot_recreate' }] : []),
    { action: 'cancel_auto_merge' },
  ],
});

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
// The answers to the actions a test cares about, by path.
let actions: Record<string, () => Response | Promise<Response>> = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => answer,
  '/api/v1/dashboard/refresh': () => answer,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
};

function respond(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input instanceof Request ? input.url : input);
  const path = new URL(url, window.location.origin).pathname;
  const action = actions[path];
  if (action) return Promise.resolve(action());
  // The dialog's description, which no case here reads.
  if (path === '/api/v1/pull-requests/details')
    return Promise.resolve(json({ error: 'not found' }, 404));
  const body = bodies[path];
  if (body !== undefined) return Promise.resolve(json(body()));
  unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
  return Promise.resolve(json({ error: 'not stubbed' }, 404));
}

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

let close = async () => {};

beforeEach(() => {
  clearState();
  resetDashboardRead();
  detailsCache.clear();
  teachShippedForges();
  actions = {};
  // No live stream: the spec aborted it.
  vi.stubGlobal(
    'EventSource',
    class {
      onmessage = null;
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = respond as typeof fetch;
  window.scrollTo(0, 0);
});

afterEach(async () => {
  await close();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  clearState();
  resetForgeCapabilities();
  const missed = unstubbed;
  unstubbed = [];
  expect(missed, 'requests with no stubbed answer').toEqual([]);
});

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('#pr-rows > .row'),
];
const rowOf = () => rows()[1];
const one = (selector: string, within: ParentNode = document) => {
  const found = within.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const all = (selector: string, within: ParentNode = document) =>
  within.querySelectorAll(selector).length;
const rect = (element: Element) => element.getBoundingClientRect();
const locate = (element: Element) => page.elementLocator(element);
const button = (row: Element, name: string | RegExp) =>
  locate(row).getByRole('button', { name, exact: true });
const updateOf = (row: Element) => button(row, 'Update branch');
const toggleOf = (row: Element) =>
  locate(row).getByRole('switch', {
    name: 'Auto-merge',
    exact: true,
    checked: true,
  });
const titleWidths = () => rows().map((r) => rect(one('.title-cell', r)).width);
const pageWidth = () => document.documentElement.scrollWidth;

async function open(width: number, armed: Record<string, unknown> = ARMED) {
  await close();
  resetDashboardRead();
  await page.viewport(width, 900);
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [GITHUB],
    pullRequests: [PLAIN, armed],
    issues: [],
    openIssueCount: 0,
    repos: [],
    hiddenDrafts: 0,
  });
  // The page sits in the layout's <main>, whose width the columns share.
  const target = document.body.appendChild(document.createElement('main'));
  const view = await render(PullRequests, { target });
  close = async () => {
    close = async () => {};
    await view.unmount();
    target.remove();
  };
  await expect.poll(() => rows().length).toBe(2);
  await document.fonts.ready;
}

async function passesAxe(why = '') {
  const { violations } = await axe.run(one('main'), { runOnly: AXE_TAGS });
  expect(
    violations.map((v) => `${v.id}: ${v.help}`),
    why,
  ).toEqual([]);
}

async function dismissToasts() {
  const toasts = () => all('#feedback-toasts .feedback-toast');
  await expect.poll(toasts).toBeGreaterThan(0);
  while (toasts() > 0)
    await userEvent.click(
      locate(one('#feedback-toasts .feedback-toast')).getByRole('button', {
        name: /^Dismiss/,
      }),
    );
}

// Counts the requests to one action's path and answers each the same way.
function counted(path: string, status: number) {
  const asked = { count: 0 };
  actions[`/api/v1/pull-requests/${path}`] = () => {
    asked.count++;
    return new Response(null, { status });
  };
  return asked;
}

// The test page sits in a scaled frame; Input events take top-level pixels.
async function tap(element: Element) {
  element.scrollIntoView({ block: 'center' });
  const b = rect(element);
  const frame = window.frameElement?.getBoundingClientRect();
  const scale = frame ? frame.width / window.innerWidth : 1;
  const point = {
    x: (frame?.left ?? 0) + (b.x + b.width / 2) * scale,
    y: (frame?.top ?? 0) + (b.y + b.height / 2) * scale,
    id: 1,
  };
  await cdp().send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [point],
  });
  await cdp().send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
}

for (const width of [1100, 1280, 1503, 1700, 1970]) {
  describe(`armed row with Update branch at ${width}px (#6360)`, () => {
    test('has the button and the toggle, no chip, and is as tall as a plain row', async () => {
      await open(width);
      const armed = rowOf();
      await expect.element(updateOf(armed)).toBeVisible();
      await expect.element(toggleOf(armed)).toBeVisible();
      expect(all('.wait-chip', armed)).toBe(0);
      expect(armed.textContent).not.toContain('Auto-merge on');
      // The button says the row is behind: no pill (#8472).
      expect(all('.merge-pill.behind', armed)).toBe(0);
      expect(armed.textContent).not.toContain('Out of date');
      // The look of every row action, after the toggle (#6481).
      expect([...updateOf(armed).element().classList]).not.toContain(
        'row-action-secondary',
      );
      // Update branch and the toggle share the action column (#8472).
      await expect
        .element(updateOf(one('.row-action-bar', armed)))
        .toBeVisible();
      const row = rect(armed).height;
      const plain = rect(rows()[0]).height;
      // The title keeps its floor (#4795). The row is within a pixel of a row
      // with no wait at all where the chip fits beside the CI pill, and one
      // line of chip taller where the column is too narrow for both.
      expect(titleWidths()[1]).toBeGreaterThanOrEqual(200);
      expect(row - plain).toBeLessThanOrEqual(width >= 1280 ? 1 : 40);
      expect(plain - row).toBeLessThanOrEqual(1);
    });
  });
}

describe('using Update branch on an armed row (#6360)', () => {
  test('Enter runs it, and the row hands over to the updating chip', async () => {
    let updates = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    actions['/api/v1/pull-requests/update-branch'] = async () => {
      updates++;
      await gate;
      return new Response(null, { status: 202 });
    };
    await open(1280);
    const armed = rowOf();
    (updateOf(armed).element() as HTMLElement).focus();
    await userEvent.keyboard('{Enter}');
    await expect
      .element(locate(rowOf()).getByRole('group', { name: /^Updating branch/ }))
      .toBeVisible();
    await expect.poll(() => updateOf(rowOf()).elements().length).toBe(0);
    release();
    await expect.poll(() => updates).toBe(1);
  });

  test('a locked Update branch keeps aria-disabled and gives its reason', async () => {
    const asked = counted('update-branch', 202);
    await open(1280, LOCKED);
    const update = updateOf(rowOf());
    await expect.element(update).toHaveAttribute('aria-disabled', 'true');
    await expect
      .element(update)
      .toHaveAccessibleDescription(/Wait for the runs to start/);
    (update.element() as HTMLElement).focus();
    await userEvent.keyboard('{Enter}');
    expect(asked.count).toBe(0);
  });

  test('a refused update leaves its reason on the row', async () => {
    // The reason stays on the row's failure line once the toast is gone (#918).
    actions['/api/v1/pull-requests/update-branch'] = () =>
      json(
        {
          error: 'conflict',
          code: 'conflict',
          message: "Can't update cleanly. Resolve the conflict on the forge.",
        },
        409,
      );
    await open(1280);
    await userEvent.click(updateOf(rowOf()));
    await expect.poll(() => document.activeElement).not.toBe(document.body);
    await dismissToasts();
    const line = locate(one('.row-feedback-line', rowOf()));
    await expect.element(line).toBeVisible();
    await expect
      .poll(() => one('.row-feedback-line', rowOf()).textContent)
      .toContain("Can't update cleanly");
  });
});

for (const [name, pr, chips] of WAITS.filter(([, , , full]) => !full)) {
  test(`an armed, behind row held by ${name} has Update branch (#6370)`, async () => {
    await open(1280, pr);
    const armed = rowOf();
    expect(updateOf(armed).elements()).toHaveLength(1);
    await expect.element(updateOf(armed)).toBeVisible();
    await expect.element(toggleOf(armed)).toBeVisible();
    // The toggle says it is on; only Merging adds a wait chip (Stopped is the merge-state chip, #6482).
    expect(all('.wait-chip', armed)).toBe(chips);
    expect(armed.textContent).not.toContain('Auto-merge on');
  });
}

// The switch and the fix fill its two places, so the pop-up offers it (#8472).
test('a stopped, behind row has Update branch in its pop-up only', async () => {
  await open(1280, armedOn('stopped', 'merge_refused'));
  const armed = rowOf();
  await expect.element(toggleOf(armed)).toBeVisible();
  expect(updateOf(armed).elements()).toHaveLength(0);
  await userEvent.click(one('.title', armed));
  await expect
    .element(
      page
        .getByRole('dialog')
        .getByRole('button', { name: 'Update branch', exact: true }),
    )
    .toBeVisible();
});

test('an armed row that is not behind has no Update branch (#6370)', async () => {
  await open(1280, armedOn('waiting', 'stacked', { behind: false }));
  await expect.element(toggleOf(rowOf())).toBeVisible();
  expect(updateOf(rowOf()).elements()).toHaveLength(0);
});

for (const width of [390, 768, 1280]) {
  test(`strict, stopped and merging rows fit with no axe violations at ${width}px (#6370)`, async () => {
    for (const [name, pr] of WAITS.filter(
      ([, , chips], i) => i === 1 || chips === 1,
    )) {
      await open(width, pr);
      const armed = rowOf();
      await expect.element(updateOf(armed)).toBeVisible();
      await expect.element(toggleOf(armed)).toBeVisible();
      expect(pageWidth(), name).toBeLessThanOrEqual(width);
      // The title keeps its floor (#4795), or on a tablet what a plain row has.
      const titles = titleWidths();
      expect(titles[1], name).toBeGreaterThanOrEqual(Math.min(200, titles[0]));
      // Nothing in the row's controls lies over another.
      const chip = armed.querySelector('.wait-chip');
      const boxes = [updateOf(armed).element(), toggleOf(armed).element(), chip]
        .filter((part): part is Element => !!part?.checkVisibility())
        .map(rect);
      for (const [i, a] of boxes.entries())
        for (const b of boxes.slice(i + 1))
          expect(
            a.x + a.width <= b.x + 1 ||
              b.x + b.width <= a.x + 1 ||
              // The toggle's 44px target may share up to 4px with the button
              // under it.
              a.y + a.height <= b.y + 4 ||
              b.y + b.height <= a.y + 4,
            name,
          ).toBe(true);
      await passesAxe(name);
    }
  });
}

// A comments pill and labels leave the title the least room (#4795).
for (const width of [1000, 1280, 1503]) {
  test(`comments pill, labels and Update branch keep the title 200px at ${width}px`, async () => {
    await open(width, { ...ARMED, reviewComments: 4, unresolvedThreads: 1 });
    await expect.element(updateOf(rowOf())).toBeVisible();
    expect(titleWidths()[1]).toBeGreaterThanOrEqual(200);
  });
}

for (const [label, action, path] of BOTS) {
  const rebaseOf = (row: Element) => button(row, label);

  for (const width of [390, 768, 1280]) {
    test(`an armed, behind row has ${label} at ${width}px (#6380)`, async () => {
      await open(width, botPr(action));
      const armed = rowOf();
      await expect.element(rebaseOf(armed)).toBeVisible();
      await expect.element(toggleOf(armed)).toBeVisible();
      expect(all('.wait-chip', armed)).toBe(0);
      expect(armed.textContent).not.toContain('Auto-merge on');
      // Recreate stays in the pop-up.
      expect(all('.split-button-toggle', armed)).toBe(0);
      const a = rect(rebaseOf(armed).element());
      const b = rect(toggleOf(armed).element());
      expect(b.x + b.width <= a.x + 1 || b.y + b.height <= a.y + 1).toBe(true);
      expect(pageWidth()).toBeLessThanOrEqual(width);
      const titles = titleWidths();
      expect(titles[1]).toBeGreaterThanOrEqual(Math.min(200, titles[0]));
      await passesAxe();
    });
  }

  test(`${label} on an armed row asks the bot (#6380)`, async () => {
    const asked = counted(path, 204);
    await open(1280, botPr(action));
    await userEvent.click(rebaseOf(rowOf()));
    await expect.poll(() => asked.count).toBe(1);
    await expect
      .element(
        locate(rowOf()).getByRole('group', { name: /^Rebase requested/ }),
      )
      .toBeVisible();
    await expect.poll(() => rebaseOf(rowOf()).elements().length).toBe(0);
  });

  test(`a blocked ${label} is locked on an armed row (#6380)`, async () => {
    const asked = counted(path, 202);
    await open(
      1280,
      botPr(action, {
        code: 'checks_pending',
        message: 'Approve the runs first',
      }),
    );
    const rebase = rebaseOf(rowOf());
    await expect.element(rebase).toHaveAttribute('aria-disabled', 'true');
    await expect
      .element(rebase)
      .toHaveAccessibleDescription(/Approve the runs first/);
    (rebase.element() as HTMLElement).focus();
    await userEvent.keyboard('{Enter}');
    expect(asked.count).toBe(0);
  });
}

describe('touch (#6360)', () => {
  test('one tap runs Update branch, and both buttons are tall enough', async () => {
    await cdp().send('Emulation.setTouchEmulationEnabled', {
      enabled: true,
      maxTouchPoints: 5,
    });
    const asked = counted('update-branch', 202);
    await open(390);
    const armed = rowOf();
    expect(all('.wait-chip', armed)).toBe(0);
    for (const control of [updateOf(armed), toggleOf(armed)])
      expect(rect(control.element()).height).toBeGreaterThanOrEqual(44);
    expect(pageWidth()).toBeLessThanOrEqual(390);
    await tap(updateOf(armed).element());
    await expect.poll(() => asked.count).toBe(1);
  });
});

// One scan per distinct state and width: the idle row and the locked one.
for (const width of [390, 1280]) {
  test(`the armed, behind row has no axe violations at ${width}px (#6360)`, async () => {
    for (const [state, pr] of [
      ['idle', ARMED],
      ['locked', LOCKED],
    ] as const) {
      await open(width, pr);
      await expect.element(button(rowOf(), /^Update branch/)).toBeVisible();
      await passesAxe(`${state} at ${width}px`);
    }
  });
}
