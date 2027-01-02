import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mainBranchesBody } from '../../../../tests/main-branches-body-helper';
import { resetDashboardRead } from '../../lib/data/dashboard-read.svelte.js';
import Branches from './+page.svelte';
import '../../style.css';
import { railColour, tokenColour } from '../../rail-colour';

// A Main branches row as one repo's default branch draws it: the repo link, the
// status pill and its slot, the date of the run and the note for a repo with no
// pipeline. The page is mounted with its own read answered, as the e2e spec's
// mocked list was (#1224, #5868, #1961).

const realFetch = window.fetch;
const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

type Status = 'failed' | 'running' | 'passed' | 'none';

function row(fullName: string, status: Status, index: number) {
  const none = status === 'none';
  return {
    forge: 'foundry',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status,
    // The page lists the newest commit first, so each row is a minute older.
    commit: none
      ? null
      : {
          sha: 'd98f3c2',
          subject: `fix: change in ${fullName}`,
          author: 'sre-dev',
          committedAt: minutesAgo(30 + index),
        },
    failingJobs: status === 'failed' ? ['lint', 'e2e-playwright'] : [],
    finishedAt: status === 'running' || none ? null : minutesAgo(12),
    durationSeconds: status === 'running' || none ? null : 252,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    checks: {},
    latestRelease: null,
    staleSince: null,
  };
}

// The e2e spec's mixed list: two failed, one running, two passed, one with no
// pipeline, in this order.
const MIXED = [
  row('acme/ingress-controller', 'failed', 0),
  row('infra/homelab', 'failed', 1),
  row('alrayyes/forge-dashboard', 'running', 2),
  row('acme/auth-service', 'passed', 3),
  row('acme/billing', 'passed', 4),
  row('infra/wiki', 'none', 5),
];

const body = (branches: ReturnType<typeof row>[]) => ({
  generatedAt: new Date().toISOString(),
  forges: [],
  counts: {
    failed: branches.filter((b) => b.status === 'failed').length,
    running: branches.filter((b) => b.status === 'running').length,
    passed: branches.filter((b) => b.status === 'passed').length,
    none: branches.filter((b) => b.status === 'none').length,
    total: branches.length,
  },
  branches,
});

async function draw(branches = MIXED, width = 1280) {
  window.fetch = ((input: RequestInfo | URL) => {
    const at = String(input instanceof Request ? input.url : input);
    return Promise.resolve(
      at.includes('/api/v1/main-branches')
        ? new Response(JSON.stringify(body(branches)), { status: 200 })
        : new Response('{}', { status: 404 }),
    );
  }) as typeof fetch;
  await page.viewport(width, 900);
  const screen = await render(Branches);
  await expect.poll(() => rows().length).toBe(branches.length);
  return screen;
}

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="main-branch-row"]'),
];
const slotOf = (n: number) =>
  rows()[n].querySelector('.ci-slot') as HTMLElement;

const motion = (value: 'reduce' | 'no-preference') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  });

beforeEach(() => {
  localStorage.clear();
});

afterEach(async () => {
  window.fetch = realFetch;
  resetDashboardRead();
  await motion('no-preference');
  localStorage.clear();
});

test('the repo link opens in a new tab and says so', async () => {
  await draw();

  const link = rows()[0].querySelector('a.mb-repo') as HTMLAnchorElement;
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toMatch(/noopener/);
  await expect
    .element(
      page.getByRole('link', {
        name: /acme\/ingress-controller.*opens in a new tab/,
      }),
    )
    .toBeVisible();
  // The name starts with the words on screen (WCAG 2.5.3).
  const name = page
    .getByRole('link', { name: /opens in a new tab/ })
    .first()
    .element() as HTMLElement;
  expect(name).toBe(link);
});

test('the repo link carries the full owner/name as hover text (#1961)', async () => {
  await draw([row('alrayyes/forge-dashboard', 'passed', 0)]);

  expect(document.querySelector('.mb-repo')?.getAttribute('title')).toBe(
    'alrayyes/forge-dashboard',
  );
});

test('every row with a pipeline has a pill button named for its status, and there is no Show output', async () => {
  await draw();

  expect(document.body.textContent).not.toContain('Show output');
  expect(document.querySelectorAll('.mb-action, .mb-actions')).toHaveLength(0);
  for (const [n, word] of [
    [0, 'Failed'],
    [2, 'Running'],
    [3, 'Passed'],
  ] as const) {
    const control = rows()[n].querySelector('.ci-slot .ci-pill') as HTMLElement;
    expect(control.tagName).toBe('BUTTON');
    await expect
      .element(page.elementLocator(control))
      .toHaveAccessibleName(new RegExp(`^${word}\\b`));
  }
});

test('the status pill is the pull request board pill: 24px on desktop, 44px on a phone', async () => {
  await draw();
  const pill = () =>
    rows()[0].querySelector('.ci-slot .ci-pill') as HTMLElement;

  await expect
    .poll(() => pill().getBoundingClientRect().height)
    .toBeGreaterThanOrEqual(24);
  for (const n of [0, 2, 3]) {
    const own = rows()[n].querySelector('.ci-slot .ci-pill') as HTMLElement;
    await expect
      .poll(() => own.getBoundingClientRect().width, {
        message: `row ${n} status pill is 24px wide on desktop`,
      })
      .toBeGreaterThanOrEqual(24);
  }

  await page.viewport(390, 844);
  await expect
    .poll(() => pill().getBoundingClientRect().height, {
      message: 'status pill is 44px tall on a phone',
    })
    .toBeGreaterThanOrEqual(44);
});

test('a row dates its run in a <time> with the same dismissible tip as the lists (#5868)', async () => {
  await draw();

  const when = rows()[0].querySelector(
    '.mb-when .when-tip-host',
  ) as HTMLElement;
  expect(when.textContent).toContain('finished 12 min ago (ran 4m 12s)');
  const stamp = when.querySelector('time')?.getAttribute('datetime');
  expect(Number.isNaN(Date.parse(stamp ?? ''))).toBe(false);

  when.focus();
  await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
  await userEvent.keyboard('{Tab}');
  expect(document.activeElement).toBe(when);
  const tip = when.querySelector('.when-tip') as HTMLElement;
  await expect.poll(() => getComputedStyle(tip).visibility).not.toBe('hidden');
  expect(tip.textContent).toContain('Committed');
  expect(tip.textContent).toContain('Finished');

  await userEvent.keyboard('{Escape}');
  await expect
    .poll(
      () =>
        tip.getBoundingClientRect().height === 0 ||
        getComputedStyle(tip).visibility === 'hidden' ||
        getComputedStyle(tip).display === 'none',
    )
    .toBe(true);
  expect(document.activeElement).toBe(when);
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(result.violations.map((v) => v.id)).toEqual([]);
});

test('No pipeline is a quiet outlined note, neither a state nor an outcome', async () => {
  await draw();
  const note = slotOf(5).querySelector('.attr-chip') as HTMLElement;

  expect(note.textContent?.trim()).toBe('No pipeline');
  expect(slotOf(5).querySelectorAll('.ci-pill')).toHaveLength(0);
  // Right edge on the slot's right edge, as tall as the pills.
  await expect
    .poll(
      () => {
        const slot = slotOf(5).getBoundingClientRect();
        const box = note.getBoundingClientRect();
        return Math.abs(box.right - slot.right);
      },
      { message: 'the note ends on the slot right edge' },
    )
    .toBeLessThan(0.5);
  await expect
    .poll(
      () =>
        note.getBoundingClientRect().height ===
        (
          slotOf(0).querySelector('.ci-pill') as HTMLElement
        ).getBoundingClientRect().height,
      { message: 'the note is as tall as the pills' },
    )
    .toBe(true);
  const probe = document.createElement('span');
  document.body.append(probe);
  const states = ['--good', '--warning', '--critical', '--queued'].map((t) => {
    probe.style.color = `var(${t})`;
    return getComputedStyle(probe).color;
  });
  probe.remove();
  const style = getComputedStyle(note);
  expect({
    background: style.backgroundColor,
    border: style.borderTopWidth,
    animation: style.animationName,
    isState: states.includes(style.color),
  }).toEqual({
    background: 'rgba(0, 0, 0, 0)',
    border: '1px',
    animation: 'none',
    isState: false,
  });
});

test('the running glyph keeps still under reduced motion', async () => {
  await motion('reduce');
  await draw();
  const pill = slotOf(2).querySelector('.ci-pill') as HTMLElement;
  const shape = (name: string) =>
    pill.querySelector(
      `.ci-label:not(.ci-label-over) svg[data-glyph="${name}"]`,
    ) as SVGElement;

  expect(getComputedStyle(shape('arc')).display).toBe('none');
  expect(getComputedStyle(shape('clock')).display).not.toBe('none');
  expect(
    document
      .getAnimations()
      .filter((a) => a.playState === 'running')
      .map((a) => a.id),
  ).toEqual([]);
});

test('each row draws a rail in the colour of the words for its state (#6930)', async () => {
  await draw();

  expect(rows().map(railColour)).toEqual(
    [
      '--critical',
      '--critical',
      '--warning',
      '--good',
      '--good',
      '--neutral',
    ].map(tokenColour),
  );
});

// The Main branches page draws the same fixed-width CI pill as the pull request
// pages. On a phone it sits above the repository name, still a 44px target, and
// a name wraps at a hyphen. The pill's words and counts are pinned in
// web/src/lib/dashboard-ci-pill-fill.component.ts. Moved from
// tests/main-branch-pill-layout.spec.ts (#5931).

type PillStatus =
  | 'failed'
  | 'running'
  | 'passed'
  | 'cancelled'
  | 'awaiting_approval'
  | 'unknown'
  | 'none';
type Counts = {
  passed: number;
  running: number;
  waiting: number;
  failed: number;
};

const none: Counts = { passed: 0, running: 0, waiting: 0, failed: 0 };

// A row can be removed and drawn again after it first shows, so an element that
// was there a moment ago may have no box now (#5081). Every layout measurement
// goes through here: `read` takes it in one evaluate and answers null while
// something is missing, and the poll waits for two reads that match.
async function settled<T>(read: () => T | null): Promise<T> {
  let last: string | undefined;
  let value: T | undefined;
  await expect
    .poll(
      () => {
        const now = read();
        const key = now === null ? undefined : JSON.stringify(now);
        const stable = key !== undefined && key === last;
        last = key;
        value = now ?? undefined;
        return stable;
      },
      { message: 'the measurement holds still' },
    )
    .toBe(true);
  return value as T;
}

type Rect = { x: number; y: number; width: number; height: number };

// The rects of `selectors` inside the first main branch row whose text includes
// `hasText`. An element with no box counts as missing, as it does for
// boundingBox, so a hidden name can't pass a height limit with a height of 0.
// The rects of `selectors` inside the first main branch row whose text includes
// `hasText`. An element with no box counts as missing, so a hidden name can't
// pass a height limit with a height of 0.
function settledRects<K extends string>(
  selectors: Record<K, string>,
  hasText = '',
): Promise<Record<K, Rect>> {
  return settled(() => {
    const row = rows().find((e) => e.textContent?.includes(hasText));
    const out: Record<string, Rect> = {};
    for (const [key, sel] of Object.entries<string>(selectors)) {
      const el = row?.querySelector(sel);
      if (!el?.getClientRects().length) return null;
      const { x, y, width, height } = el.getBoundingClientRect();
      out[key] = { x, y, width, height };
    }
    return out as Record<K, Rect>;
  });
}

function pillRow(
  fullName: string,
  status: PillStatus,
  checks: Counts | undefined,
) {
  return {
    forge: 'github',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status,
    commit: {
      sha: 'd98f3c2',
      subject: `fix: change in ${fullName}`,
      author: 'sre-dev',
      committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
    },
    failingJobs: status === 'failed' ? ['lint'] : [],
    finishedAt: null,
    durationSeconds: null,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    // The server always sends the counts; a row with none says so with zeros.
    checks: { ...none, skipped: 0, unknown: 0, ...checks },
    latestRelease: null,
    staleSince: null,
  };
}

const BRANCHES = [
  pillRow('acme/red', 'failed', {
    passed: 8,
    running: 1,
    waiting: 2,
    failed: 3,
  }),
  pillRow('acme/going', 'running', {
    passed: 5,
    running: 2,
    waiting: 3,
    failed: 0,
  }),
  pillRow('acme/green', 'passed', {
    passed: 12,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
  pillRow('acme/plain', 'passed', none),
  pillRow('acme/older', 'failed', undefined),
  pillRow('acme/stopped', 'cancelled', {
    passed: 2,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
];

const BRANCH_PILLS = [
  pillRow('acme/red', 'failed', {
    passed: 8,
    running: 1,
    waiting: 2,
    failed: 3,
  }),
  pillRow('acme/going', 'running', {
    passed: 5,
    running: 2,
    waiting: 3,
    failed: 0,
  }),
  pillRow('acme/green', 'passed', {
    passed: 12,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
  pillRow('acme/stopped', 'cancelled', {
    passed: 2,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
];

describe('Main branches pill', () => {
  async function open(
    branches: ReturnType<typeof pillRow>[],
    width = 1280,
    height = 800,
  ) {
    window.fetch = ((input: RequestInfo | URL) => {
      const at = String(input instanceof Request ? input.url : input);
      return Promise.resolve(
        at.includes('/api/v1/main-branches')
          ? new Response(
              JSON.stringify(
                mainBranchesBody({
                  generatedAt: new Date().toISOString(),
                  branches,
                }),
              ),
              { status: 200 },
            )
          : new Response('{}', { status: 404 }),
      );
    }) as typeof fetch;
    await page.viewport(width, height);
    await render(Branches);
    await expect.poll(() => rows().length).toBe(branches.length);
  }

  const pill = (repo: string) =>
    rows()
      .find((r) => r.textContent?.includes(repo))
      ?.querySelector('.ci-pill') as HTMLElement;
  const shown = '.ci-label:not(.ci-label-over)';
  const countOf = (repo: string) =>
    pill(repo).querySelector(`${shown} .ci-count`)?.textContent?.trim();
  const named = (el: HTMLElement, name: string) =>
    expect.element(page.elementLocator(el)).toHaveAccessibleName(name);

  test('a running branch shows the word and one count, a finished one the word alone', async () => {
    await open(BRANCH_PILLS);

    await expect.poll(() => countOf('acme/going')).toBe('5/10');
    expect(
      getComputedStyle(pill('acme/going')).getPropertyValue('--fill').trim(),
    ).toBe('50%');
    expect(countOf('acme/green')).toBe('');
    await named(pill('acme/red'), 'Failing 11 of 14 checks done, 3 failed');
  });

  test('a failing branch with a job still running draws the failing glyph', async () => {
    // The older row, which sends no counts, is drawn beside the four others.
    await open(BRANCHES);

    const glyph = `${shown} svg[data-glyph="failing"]`;
    await expect
      .element(
        page.elementLocator(
          pill('acme/red').querySelector(glyph) as HTMLElement,
        ),
      )
      .toBeVisible();
    for (const repo of ['acme/going', 'acme/older']) {
      expect(
        pill(repo).querySelectorAll('svg[data-glyph="failing"]'),
      ).toHaveLength(0);
    }
  });

  test('on a phone nothing scrolls sideways', async () => {
    await open(BRANCH_PILLS, 390);

    const { overflow } = await settled(() =>
      document.querySelector('[data-testid="main-branch-row"] .ci-pill')
        ? {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
          }
        : null,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  describe('repo names beside the pill', () => {
    const capsule = { passed: 8, running: 1, waiting: 2, failed: 3 };
    const NAMES = [
      'example-org/api-gateway',
      'sandbox/dotfiles',
      'alrayyes/forge-dashboard',
    ];

    test('on a phone a name that fits stays on one line', async () => {
      await open(
        NAMES.map((n) => pillRow(n, 'failed', capsule)),
        390,
        844,
      );
      for (const name of NAMES) {
        const { repo } = await settledRects({ repo: '.mb-repo' }, name);
        expect(repo.height, name).toBeLessThan(24);
      }
    });

    test('on a phone the capsule sits above the name and still opens the panel at 44px', async () => {
      await open([pillRow(NAMES[1], 'failed', capsule)], 390, 844);
      const { pill, name } = await settledRects({
        pill: '.ci-pill',
        name: '.mb-repo',
      });
      expect(pill.y + pill.height).toBeLessThanOrEqual(name.y);
      expect(pill.height).toBeGreaterThanOrEqual(44);
    });

    test('a name longer than the row wraps at a hyphen, not inside a word', async () => {
      await open(
        [
          pillRow(
            'acme/very-long-repository-name-for-the-wrapping-check',
            'failed',
            capsule,
          ),
        ],
        390,
        844,
      );
      const lines = await settled(() => {
        const el = document.querySelector('.mb-repo');
        if (!el?.getClientRects().length) return null;
        const range = document.createRange();
        // The name sits beside the anchors the marker leaves in the link.
        const text = [...el.childNodes].find(
          (node) => node.nodeType === Node.TEXT_NODE && node.textContent,
        ) as Text;
        const out: string[] = [];
        let top = -1;
        let line = '';
        for (let i = 0; i < text.length; i++) {
          range.setStart(text, i);
          range.setEnd(text, i + 1);
          const y = Math.round(range.getBoundingClientRect().top);
          if (top !== -1 && y !== top) {
            out.push(line);
            line = '';
          }
          top = y;
          line += text.data[i];
        }
        out.push(line);
        return out;
      });
      expect(lines.length).toBeGreaterThan(1);
      for (const l of lines.slice(0, -1)) expect(l).toMatch(/[-/]$/);
    });

    test('above 420px the capsule stays top right of the row', async () => {
      await open([pillRow(NAMES[1], 'failed', capsule)], 820);
      const { pill, name } = await settledRects({
        pill: '.ci-pill',
        name: '.mb-repo',
      });
      expect(pill.x).toBeGreaterThan(name.x + name.width);
    });
  });

  // Every status the page can draw, the long phrase of a held run included: its
  // pill says "Approval" and keeps the whole phrase in its name, so no word is
  // clipped in the 6.25rem track at any width.
  const EVERY = [
    pillRow('acme/red', 'failed', {
      passed: 8,
      running: 1,
      waiting: 2,
      failed: 3,
    }),
    pillRow('acme/going', 'running', {
      passed: 5,
      running: 2,
      waiting: 3,
      failed: 0,
    }),
    pillRow('acme/green', 'passed', {
      passed: 12,
      running: 0,
      waiting: 0,
      failed: 0,
    }),
    pillRow('acme/stopped', 'cancelled', undefined),
    pillRow('acme/held', 'awaiting_approval', undefined),
    pillRow('acme/odd', 'unknown', {
      passed: 1,
      running: 0,
      waiting: 0,
      failed: 0,
    }),
  ];

  for (const [width, height, minHeight] of [
    [1280, 800, 24],
    [1920, 1080, 24],
    [390, 844, 44],
  ] as const) {
    describe(`every branch pill at ${width}px`, () => {
      test('has one box, a big enough target, and no clipped word', async () => {
        await open(EVERY, width, height);
        const boxes = await settled(() => {
          const now = [
            ...document.querySelectorAll(
              '[data-testid="main-branch-row"] .ci-pill',
            ),
          ].map((e) => {
            const r = e.getBoundingClientRect();
            const label = e.querySelector(shown);

            return {
              w: Math.round(r.width),
              h: Math.round(r.height),
              clipped: label ? label.scrollWidth > label.clientWidth : true,
              word: e.querySelector(`${shown} .ci-word`)?.textContent,
            };
          });

          return now.length === EVERY.length ? now : null;
        });

        expect(new Set(boxes.map((b) => b.w)).size).toBe(1);
        expect(new Set(boxes.map((b) => b.h)).size).toBe(1);
        expect(boxes[0].h).toBeGreaterThanOrEqual(minHeight);
        expect(boxes.filter((b) => b.clipped).map((b) => b.word)).toEqual([]);
        expect(boxes.map((b) => b.word)).toContain('Approval');
      });

      test('the held run says Approval and keeps the phrase in its name', async () => {
        await open(EVERY, width, height);
        const held = pill('acme/held');

        expect(
          held.querySelector(`${shown} .ci-word`)?.textContent?.trim(),
        ).toBe('Approval');
        await named(held, 'Approval Waiting for approval');
      });
    });
  }

  const durations = () =>
    [...pill('acme/going').querySelectorAll('.ci-fill, .ci-label-over')].map(
      (e) => getComputedStyle(e).transitionDuration,
    );

  test('the fill has no transition when the reader asks for less motion', async () => {
    await motion('reduce');
    await open(BRANCH_PILLS);

    expect(durations()).toEqual(['0s', '0s']);
  });

  test('the fill moves for a reader who has not asked for less motion', async () => {
    await motion('no-preference');
    await open(BRANCH_PILLS);

    expect(durations()).toEqual(['0.4s', '0.4s']);
  });

  // The count sits inside the capsule, on its track, so it is read against what
  // the track really draws behind it (the state's tint, or the sunken surface
  // under a fill), whatever tint a row's status gives it. The ink over the fill
  // is held in ci-pill-contrast.test.ts.
  for (const scheme of ['light', 'dark'] as const) {
    test(`the count reads at 4.5:1 on every capsule's own background, ${scheme}`, async () => {
      await cdp().send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: scheme }],
      });
      expect(matchMedia(`(prefers-color-scheme: ${scheme})`).matches).toBe(
        true,
      );
      await open(EVERY);
      const ratios = (() => {
        const rgb = (c: string) =>
          (c.match(/[\d.]+/g) ?? []).map(Number) as number[];
        const lum = ([r, g, b]: number[]) => {
          const [x, y, z] = [r, g, b].map((v) => {
            const c = v / 255;

            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });

          return 0.2126 * x + 0.7152 * y + 0.0722 * z;
        };
        // The first background up the tree that is not transparent.
        const backdrop = (el: Element): number[] => {
          for (let e: Element | null = el; e; e = e.parentElement) {
            const c = rgb(getComputedStyle(e).backgroundColor);
            if (c.length >= 3 && (c[3] === undefined || c[3] > 0.99)) return c;
          }

          return [255, 255, 255];
        };

        return [...document.querySelectorAll('.mb-row[data-status]')].map(
          (row) => {
            const count = row.querySelector(
              '.ci-label:not(.ci-label-over) .ci-count',
            );
            if (!count) return { status: 'missing', ratio: 0 };
            const [a, b] = [
              lum(rgb(getComputedStyle(count).color)),
              lum(backdrop(count)),
            ].sort((x, y) => y - x);

            return {
              status: row.getAttribute('data-status'),
              ratio: (a + 0.05) / (b + 0.05),
            };
          },
        );
      })();

      expect(ratios).toHaveLength(EVERY.length);
      expect(ratios.filter((r) => r.ratio < 4.5)).toEqual([]);
    });
  }
});
