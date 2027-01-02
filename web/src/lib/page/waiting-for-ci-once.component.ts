import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  allowedActionsFixture,
  allowedActionsFor,
  kindFor,
  outputFor,
  type StandInPR,
  statusFor,
} from '../../../../tests/allowed-actions-stand-in';
import { factsOf } from '../../../../tests/check-facts';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The wait for CI is said once on a row, in the same place whether or not
// auto-merge is armed, and only while the CI pill says the checks are still
// running. The status line, the locked Merge and the armed wait all read the
// snapshot while the pill can read the live jobs, so a row could say both
// "Passed" and "Waiting for CI" (#4408). A wait on CI draws no chip (#5886):
// the CI pill says it, and an armed row's pressed toggle describes the wait.
// The edges (#4435): the armed wait follows the pill whatever the status says,
// a stale armed row keeps a way to disarm, and every case says why Merge is
// locked. The real Dashboard is mounted over a stand-in answer from
// /api/v1/dashboard and a stand-in for the live job lists, with the app's
// styles, in both colour schemes at the three widths the e2e spec used. Moved
// from tests/waiting-for-ci-once.spec.ts (#5931).

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const table = generated as { forges: Record<string, object> };

type Item = Record<string, unknown>;

function pr(number: number, title: string, over: Item = {}): Item {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://example.test/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'pending',
    checks: { passed: 1, running: 1, waiting: 0, failed: 0 },
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'blocked',
    ...over,
  };
}

const ARMED = {
  autoMergeEnabled: true,
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for the checks to pass.',
  },
};

const PLAIN = pr(1, 'Plain');
const ARMED_PR = pr(2, 'Armed', ARMED);
// The armed wait's code says CI, but the status is another wait.
const ARMED_DRAFT = pr(4, 'Armed draft', { ...ARMED, draft: true });
const CHECKING = pr(5, 'Checking', { mergeStatus: 'checking' });
const BLOCKED = pr(8, 'Blocked', { ci: 'success' });
const READY = pr(3, 'Ready', { ci: 'success', mergeStatus: 'mergeable' });

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
// The job state every pull request's live list answers with, once the page
// watches it; none leaves the page with the snapshot alone.
let jobState: string | undefined;

// What the pop-up reads about a pull request once it opens.
const none = { count: 0, logins: [] };
const details = {
  description: {
    text: '',
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

type Listener = (event: { data?: string }) => void;
type Subject = {
  kind: string;
  forge: string;
  fullName: string;
  number: number;
};

// A stream that opens at once and carries the named "run" events the page
// asks for with its watch.
let sources: FakeSource[] = [];
class FakeSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: Listener | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, Listener[]>();
  constructor(public url: string) {
    sources.push(this);
    // As a stream that connected: the page forgets the lists it held and posts
    // its watch again.
    queueMicrotask(() => {
      this.onopen?.();
      this.dispatch('open', {});
    });
  }
  addEventListener(type: string, fn: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener() {}
  dispatch(type: string, event: { data?: string }) {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  close() {
    this.readyState = 2;
  }
}

// The server's side of the watch: each pull request newly watched is listed
// with two jobs in the state the test set.
function list(subject: Subject) {
  const checks = [0, 1].map((i) => ({
    name: `job-${i}`,
    ...factsOf(jobState as string),
    jobId: 100 + i,
    url: '',
  }));
  const data = JSON.stringify({
    ...subject,
    key: 'run/1/1',
    runId: 1,
    runAttempt: 1,
    checks,
    final: true,
  });
  for (const source of sources) source.dispatch('run', { data });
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

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => answer,
  '/api/v1/pull-requests/details': () => details,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
};

// The watch is answered at once, and each pull request in it is listed a
// moment later, as the server does for a stream that has just opened.
function watched(init?: RequestInit) {
  const body = JSON.parse(String(init?.body)) as { subjects: Subject[] };
  if (jobState !== undefined)
    for (const subject of body.subjects) setTimeout(() => list(subject), 0);
  return Promise.resolve(new Response(null, { status: 204 }));
}

beforeEach(() => {
  clearState();
  teachShippedForges();
  jobState = undefined;
  sources = [];
  vi.stubGlobal('EventSource', FakeSource);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard/stream/watch') return watched(init);
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme');
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

// What the server adds to each pull request (allowedActions, status, kind and
// outOfDate), from the same table the e2e stand-in reads: the raw fields stay
// the test's, the rest is the server's answer for them.
function served(item: Item): Item {
  const raw = item as unknown as StandInPR;
  return {
    allowedActions: allowedActionsFor(raw),
    status: statusFor(raw),
    kind: kindFor(raw),
    outOfDate: outputFor(allowedActionsFixture, {
      forge: 'github',
      behind: raw.behind,
      empty: raw.empty,
    }).outOfDate,
    ...item,
  };
}

async function open(pullRequests: Item[], state?: string) {
  jobState = state;
  answer = {
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: pullRequests.map(served),
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await render(Dashboard, { view: 'pulls' });
  // An earlier test's click leaves the mouse where this page's list now is,
  // and a board the pointer rests on holds back the live pill. Park it on the
  // heading.
  await userEvent.hover(page.getByRole('heading', { level: 1 }));
  await expect
    .poll(() => document.querySelectorAll('#pr-rows > .row').length)
    .toBe(pullRequests.length);
}

const row = (title: string) => {
  const found = [
    ...document.querySelectorAll<HTMLElement>('#pr-rows > .row'),
  ].filter((el) => el.textContent?.toLowerCase().includes(title.toLowerCase()));
  expect(found, `one row says ${title}`).toHaveLength(1);
  return found[0];
};
const within = (el: Element) => page.elementLocator(el);
const switchOf = (el: Element, checked = true) =>
  within(el).getByRole('switch', { name: 'Auto-merge', checked });
const mergeButtons = (el: Element) =>
  within(el).getByRole('button', { name: 'Merge', exact: true }).elements();
// Every element on the row that says it is waiting for CI.
const waitingWords = (el: Element) =>
  within(el)
    .getByText(/waiting for ci/i)
    .elements().length;
const count = (el: Element, selector: string) =>
  el.querySelectorAll(selector).length;
const pill = (title: string) => row(title).querySelector('.ci-pill');

// The pill reads the live jobs once they arrive.
const pillSays = (title: string, words: string | RegExp) =>
  expect
    .poll(() => pill(title)?.textContent ?? '')
    .toMatch(typeof words === 'string' ? new RegExp(words) : words);

async function axeClean() {
  const { violations } = await axe.run(document, { runOnly: AXE_TAGS });
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

async function dialogOf(title: string) {
  await within(row(title))
    .getByRole('button', { name: /^#\d+ / })
    .click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect.element(dialog).toBeVisible();
  return dialog;
}

// Each test at every width and in both colour schemes, as the e2e spec ran.
function eachLook(name: string, fn: () => Promise<void>) {
  for (const scheme of ['light', 'dark']) {
    for (const width of [1400, 1000, 390]) {
      test(`${name} (${scheme}, ${width}px)`, async () => {
        document.documentElement.setAttribute('data-theme', scheme);
        await page.viewport(width, 900);
        await fn();
      });
    }
  }
}

eachLook(
  'an unarmed row says nothing about CI beyond its pill, and an armed row says it on the toggle, not a chip',
  async () => {
    await open([PLAIN, ARMED_PR]);
    const plain = row('Plain');
    const armed = row('Armed');

    // The CI pill says Running, so there is no "Waiting for CI" (#5886).
    expect(waitingWords(plain)).toBe(0);
    expect(count(plain, '.wait-chip')).toBe(0);
    expect(count(plain, '.status-area')).toBe(0);
    expect(mergeButtons(plain)).toHaveLength(0);

    // The pressed toggle carries the wait, so no words and no chip (#5886).
    expect(waitingWords(armed)).toBe(0);
    expect(count(armed, '.wait-chip')).toBe(0);
    await expect
      .element(switchOf(armed))
      .toHaveAccessibleDescription(/waiting for ci/i);
    expect(count(armed, '.status-area')).toBe(0);
    expect(mergeButtons(armed)).toHaveLength(0);
  },
);

eachLook('the pop-up says it once too', async () => {
  await open([ARMED_PR]);
  const dialog = await dialogOf('Armed');
  // The pop-up has no chip, so the wait is Merge's one line there.
  await expect
    .poll(() => dialog.getByText(/after ci|waiting for ci/i).elements().length)
    .toBe(1);
});

eachLook(
  'a pill that says Passed leaves no CI wait on the row, only the forge refresh chip',
  async () => {
    await open([PLAIN, ARMED_PR], 'success');
    for (const title of ['Plain', 'Armed']) {
      const r = row(title);
      await pillSays(title, 'Passed');
      expect(waitingWords(r)).toBe(0);
      expect(count(r, '.status-area')).toBe(0);
      if (title === 'Armed') expect(count(r, '.wait-chip')).toBe(0);
      else {
        await expect
          .poll(() =>
            [...r.querySelectorAll('.wait-chip .wait-chip-label')].map(
              (label) => label.textContent?.replace(/\s+/g, ' ').trim(),
            ),
          )
          .toEqual(['Waiting for the forge']);
        await expect
          .element(within(r).getByText('Waiting for the forge'))
          .toBeVisible();
      }
    }
  },
);

eachLook(
  'the chip beside a Passed pill says where to look, not only that it is updating',
  async () => {
    // The snapshot still waits on a check that the job list never shows
    // (#4433), so the lock can outlast one refresh.
    await open([PLAIN], 'success');
    await pillSays('Plain', 'Passed');
    const chip = within(row('Plain').querySelector('.wait-chip') as Element);
    await expect
      .element(chip)
      .toHaveAccessibleDescription(/updating from the latest ci results/i);
    await expect
      .element(chip)
      .toHaveAccessibleDescription(/open the pull request on the forge/i);
  },
);

const NAMED = pr(6, 'Named', {
  pendingChecks: ['deploy/gate', 'external/scan'],
});

eachLook(
  'the chip names the check the server says the forge waits on',
  async () => {
    // The server names the check no job shows (#4442).
    await open([NAMED], 'success');
    await pillSays('Named', 'Passed');
    await expect
      .element(within(row('Named').querySelector('.wait-chip') as Element))
      .toHaveAccessibleDescription(
        /waiting on deploy\/gate and external\/scan/i,
      );
    await axeClean();
  },
);

eachLook('the pop-up names the check in its locked Merge line', async () => {
  await open([NAMED], 'success');
  const dialog = await dialogOf('Named');
  await expect
    .poll(
      () =>
        dialog
          .getByText(
            "The forge is waiting on deploy/gate and external/scan, which the pipeline doesn't list.",
          )
          .elements().length,
    )
    .toBe(1);
});

eachLook(
  'a long check name with markup stays text, wraps inside the row and stays readable in full',
  async () => {
    const name = `<img src=x onerror="window.__pwned=1">/${'very-long-check-name-'.repeat(8)}end`;
    await open([pr(6, 'Named', { pendingChecks: [name] })], 'success');
    await pillSays('Named', 'Passed');
    const r = row('Named');

    // The chip's description carries the whole name, as text.
    await expect
      .element(within(r.querySelector('.wait-chip') as Element))
      .toHaveAccessibleDescription(
        new RegExp(
          `waiting on ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
          'i',
        ),
      );
    expect(r.querySelectorAll('img[src="x"]')).toHaveLength(0);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    // The row doesn't grow a horizontal scrollbar.
    expect(
      document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ).toBe(true);
    await axeClean();
  },
);

eachLook(
  'an armed row whose status is not a CI wait keeps the pressed toggle and no chip beside a Passed pill',
  async () => {
    await open([ARMED_DRAFT], 'success');
    const r = row('Armed draft');
    await pillSays('Armed draft', 'Passed');
    expect(waitingWords(r)).toBe(0);
    expect(count(r, '.wait-chip')).toBe(0);
    await expect.element(switchOf(r)).toBeVisible();
  },
);

eachLook(
  'a stale armed row keeps the Auto-merge switch, which says why',
  async () => {
    await open([ARMED_PR], 'success');
    const r = row('Armed');
    await pillSays('Armed', 'Passed');
    expect(count(r, '.wait-chip')).toBe(0);
    const toggle = within(
      r.querySelector('.row-action-bar') as Element,
    ).getByRole('switch', { name: 'Auto-merge', exact: true, checked: true });
    await expect.element(toggle).toBeVisible();
    await expect
      .element(toggle)
      .toHaveAccessibleDescription(/updating from the latest ci results/i);
  },
);

eachLook(
  'a live Running pill keeps the wait on the armed toggle only, with no locked Merge',
  async () => {
    await open([PLAIN, ARMED_PR], 'running');
    for (const title of ['Plain', 'Armed']) {
      await pillSays(title, /running/i);
      expect(mergeButtons(row(title))).toHaveLength(0);
    }
    expect(waitingWords(row('Plain'))).toBe(0);
    expect(waitingWords(row('Armed'))).toBe(0);
    await expect
      .element(switchOf(row('Armed')))
      .toHaveAccessibleDescription(/waiting for ci/i);
  },
);

eachLook(
  'a pull request still checking for conflicts is no CI wait: it says so in one line and never claims to update from CI',
  async () => {
    await open([CHECKING], 'success');
    const r = row('Checking');
    // The live jobs have to arrive first, or the not-stale check is empty.
    await pillSays('Checking', 'Passed');
    await expect
      .element(within(r).getByText('Checking for conflicts'))
      .toBeVisible();
    expect(mergeButtons(r)).toHaveLength(0);
    expect(
      within(r)
        .getByText(/updating from the latest ci/i)
        .elements(),
    ).toHaveLength(0);
  },
);

eachLook(
  'a locked Merge looks different from an enabled one and has no axe violations',
  async () => {
    await open([BLOCKED, READY]);
    const style = (el: Element) => {
      const s = getComputedStyle(el);
      return `${s.borderTopStyle}|${s.backgroundColor}|${s.color}`;
    };
    const merge = (title: string) => mergeButtons(row(title))[0];
    // Two buttons that have not painted yet read the same, so read both again
    // until they differ. Forced colors drop background and text colour, so the
    // border style has to carry the difference.
    await expect
      .poll(() => {
        const locked = style(merge('Blocked'));
        const enabled = style(merge('Ready'));
        return {
          differ: locked !== enabled,
          borderDiffers: locked.split('|')[0] !== enabled.split('|')[0],
        };
      })
      .toEqual({ differ: true, borderDiffers: true });
    await axeClean();
  },
);

// The stale-CI rule swaps the armed wait's words for refresh words only for a
// snapshot that read CI as pending (#4482). The other waits are not about CI,
// and a run that already ended is what the wait names, so a Passed pill leaves
// them on the toggle's description. None of them draws a chip (#5886).
const armedWith = (title: string, code: string, over = {}) =>
  pr(10, title, {
    autoMergeEnabled: true,
    autoMerge: { state: 'waiting', code, message: `Held: ${code}.` },
    ...over,
  });

for (const [code, label] of [
  ['stacked', 'Waiting for parent'],
  ['behind', 'Waiting for update'],
] as const) {
  eachLook(
    `a ${code} wait is on the pressed toggle beside a Passed pill, with no stale second one`,
    async () => {
      await open([armedWith('Armed', code)], 'success');
      const r = row('Armed');
      await pillSays('Armed', 'Passed');

      expect(count(r, '.wait-chip')).toBe(0);
      // The action column carries the one Auto-merge switch; a stale rule would add another.
      const disarm = within(r).getByRole('switch', {
        name: 'Auto-merge',
        exact: true,
        checked: true,
      });
      expect(disarm.elements()).toHaveLength(1);
      await expect
        .element(disarm)
        .toHaveAccessibleDescription(new RegExp(label));
    },
  );
}

eachLook(
  'a CI wait whose snapshot already ended is on the toggle beside a Passed pill',
  async () => {
    await open(
      [armedWith('Ended', 'checks_pending', { ci: 'failure' })],
      'success',
    );
    const r = row('Ended');
    await pillSays('Ended', 'Passed');
    expect(count(r, '.wait-chip')).toBe(0);
    await expect
      .element(switchOf(r))
      .toHaveAccessibleDescription(/Waiting for CI/);
  },
);

test('focusing the chip on a stale row shows the reason without a hover', async () => {
  await page.viewport(390, 900);
  await open([PLAIN], 'success');
  const r = row('Plain');
  await pillSays('Plain', 'Passed');
  // Tab to it as a person without a mouse does: the test page itself is not
  // focused, so a script's focus() fires no focusin.
  const chip = r.querySelector('.wait-chip');
  for (let i = 0; i < 30 && document.activeElement !== chip; i++)
    await userEvent.tab();
  expect(document.activeElement).toBe(chip);
  // Both sentences are the one tip, drawn beside the focused chip.
  const tip = r.querySelector('.wait-chip-tip') as HTMLElement;
  await expect.element(within(tip)).toBeVisible();
  expect(tip.textContent).toMatch(/Updating from the latest CI results/);
  expect(tip.textContent).toMatch(/open the pull request on the forge/i);
});
