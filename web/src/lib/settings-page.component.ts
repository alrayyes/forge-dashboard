import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Settings from '../routes/(app)/settings/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import { groupFromHash } from './settings-groups.js';
import FIXTURE from './settings-page.fixture.json';

// The Settings page's own layout, mounted with the app's styles over a stubbed
// API: field buttons inside their borders (#4850, #4863), the room under Save
// (#4851), and the Repositories filter box and table at narrow widths and large
// text (#4855, #4868, #4886).
// Moved from tests/settings-field-buttons-inside.spec.ts,
// settings-save-gap.spec.ts, repositories-filter-box-fit.spec.ts and
// repositories-table-reflow.spec.ts (#5931).

const SCHEMES = ['light', 'dark'] as const;
const WIDTHS = [320, 390, 768, 1280];
const RING = 3; // 2px outline plus 1px offset
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const realFetch = window.fetch;
const styles: HTMLStyleElement[] = [];

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

// The API answers as a fresh server with an encryption key and no saved app
// gives them, with one passkey. A request with no answer here fails the test,
// so no group can be measured in its error state unnoticed.
const ANSWERS = new Map<string, unknown>(Object.entries(FIXTURE.answers));
const tokens: object[] = [];
const unstubbed: string[] = [];
let settingsAnswer: object = {};

function answer(input: RequestInfo | URL, init?: RequestInit) {
  const path = new URL(String(input), window.location.origin).pathname;
  const method = init?.method ?? 'GET';
  if (path === '/api/v1/tokens' && method === 'POST') {
    const { token, ...listed } = FIXTURE.newToken;
    tokens.push(listed);
    return json({ ...listed, token }, 201);
  }
  if (method === 'GET' && path === '/api/v1/tokens') return json(tokens);
  if (method === 'GET' && path === '/api/v1/settings')
    return json({ ...(ANSWERS.get(path) as object), ...settingsAnswer });
  if (method === 'GET' && ANSWERS.has(path)) return json(ANSWERS.get(path));
  unstubbed.push(`${method} ${path}`);
  return json({ error: 'not stubbed' }, 404);
}

const repo = (forge: string, name: string, extra: object = {}) => ({
  forge,
  fullName: `somebody/${name}`,
  url: `https://example.test/somebody/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  ...extra,
});

const FIVE_FORGES = [
  repo('foundry', 'app'),
  repo('citadel', 'wiki'),
  repo('harbour', 'tools'),
  repo('bastion', 'docs'),
  repo('lantern', 'site'),
];

// The values differ, so every filter group has something to offer.
const OFFERED = [
  repo('foundry', 'app', { autoUpdateBranch: true }),
  repo('citadel', 'wiki', { rebaseBots: true }),
  repo('harbour', 'tools'),
  repo('bastion', 'docs'),
  repo('lantern', 'site'),
  repo('foundry', 'old', { ignored: true, ignoredPRs: true }),
];

type Options = {
  width: number;
  scheme?: 'light' | 'dark';
  group: string;
  text?: number;
  repos?: object[];
  // Fields of the settings answer to change from the fresh server's.
  settings?: object;
};

function addStyle(content: string) {
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = content;
  styles.push(style);
}

async function open({
  width,
  scheme = 'light',
  group,
  text = 100,
  repos = [],
  settings = {},
}: Options) {
  settingsAnswer = settings;
  document.documentElement.setAttribute('data-theme', scheme);
  await page.viewport(width, 900);
  window.fetch = answer as typeof fetch;
  history.replaceState(history.state, '', `#${group}`);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    // A forge whose auto-merge the dashboard drives puts a card under Save.
    forges: [
      {
        forge: 'foundry',
        reachable: true,
        repoCount: 1,
        capabilities: { autoMergeManager: 'app' },
      },
    ],
    pullRequests: [],
    issues: [],
    repos,
    firstRefreshDone: true,
  } as never);
  const screen = await render(Settings);
  if (text !== 100) addStyle(`html { font-size: ${text}% !important; }`);
  await expect.poll(() => byId(group).hidden).toBe(false);
  // A saved username arriving says the settings read has been applied.
  await expect
    .poll(() =>
      all<HTMLInputElement>('#connections input').some(
        (input) => input.value === 'somebody',
      ),
    )
    .toBe(true);
  // Connections and the passkey list are drawn from their answers.
  await expect
    .poll(() => document.getElementById(FIXTURE.appCreateTitleId))
    .not.toBeNull();
  await expect
    .poll(() => byId('passkey-list').textContent)
    .toContain('Initial passkey');
  expect(document.body.textContent).not.toContain('could not be loaded');
  await document.fonts.ready;
  return screen;
}

afterEach(() => {
  const missed = unstubbed.splice(0);
  tokens.length = 0;
  settingsAnswer = {};
  window.fetch = realFetch;
  resetDashboardRead();
  for (const style of styles.splice(0)) style.remove();
  document.documentElement.removeAttribute('data-theme');
  history.replaceState(history.state, '', window.location.pathname);
  expect(missed, 'requests with no stubbed answer').toEqual([]);
});

const byId = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`no #${id}`);
  return el;
};
const all = <T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document,
) => [...root.querySelectorAll<T & Element>(selector)] as T[];
const visible = (el: Element) => (el as HTMLElement).offsetParent !== null;
const box = (el: Element) => el.getBoundingClientRect();

const violations = async (context: Element, tags?: string[]) =>
  (await axe.run(context, tags ? { runOnly: tags } : {})).violations.map(
    (v) => `${v.id}: ${v.help}`,
  );

// --- Buttons inside fields -------------------------------------------------

const inside = (inner: DOMRect, outer: DOMRect, { pad = 0, border = 0 } = {}) =>
  inner.left - pad >= outer.left + border &&
  inner.top - pad >= outer.top + border &&
  inner.right + pad <= outer.right - border &&
  inner.bottom + pad <= outer.bottom - border;

for (const scheme of SCHEMES) {
  for (const width of WIDTHS) {
    for (const text of [100, 150, 175]) {
      test(`the buttons in Settings fields sit inside them at ${width}px, ${text}% text, ${scheme}`, async () => {
        await open({ width, scheme, text, group: 'display' });
        const groups = all('.group[id]').map((el) => el.id);
        expect(groups.length).toBeGreaterThan(1);
        let checked = 0;
        let toggles = 0;
        let sawReveal = false;

        for (const group of groups) {
          window.location.hash = group;
          // Not every wrapper with an id is a group of its own: such a hash
          // opens the group the page picks for it.
          await expect
            .poll(() => byId(groupFromHash(`#${group}`).group).hidden)
            .toBe(false);
          // Open every disclosure so a field inside one is measured too.
          for (const d of all<HTMLDetailsElement>('details')) d.open = true;
          if (group === 'integrations') {
            // The new-token field only exists once a token is made.
            await userEvent.fill(byId('token-label'), 'ci script');
            await userEvent.click(
              document.querySelector(
                '#token-form button[type="submit"]',
              ) as HTMLElement,
            );
            await expect
              .poll(() => visible(byId('token-reveal-field')))
              .toBe(true);
            // The list is read again, so the made token has its row.
            await expect
              .poll(() => all('#api-token-list li').map((li) => li.textContent))
              .toEqual([expect.stringContaining(FIXTURE.newToken.label)]);
          }
          for (const [i, wrap] of all('.token-input')
            .filter(visible)
            .entries()) {
            const field = wrap.querySelector('input') as HTMLInputElement;
            const buttons = all('button', wrap);
            if (buttons.length === 0) continue;
            const where = `#${group} field ${i}`;
            for (const [j, button] of buttons.entries()) {
              expect(
                inside(box(button), box(field), { border: 1 }),
                `${where} button ${j}`,
              ).toBe(true);
              button.focus();
              expect(
                inside(box(button), box(field), { border: 1, pad: RING }),
                `${where} button ${j} focus ring`,
              ).toBe(true);
              if (button.classList.contains('token-toggle')) toggles++;
            }
            // Text in the field ends before the first button starts, so a long
            // value can't be hidden under one.
            await expect
              .poll(
                () =>
                  box(field).right -
                  1 -
                  Number.parseFloat(getComputedStyle(field).paddingRight) -
                  box(buttons[0]).left,
                { message: `${where} text runs under a button` },
              )
              .toBeLessThanOrEqual(0);
            field.focus();
            const card = field.closest('.card') as Element;
            expect(
              inside(box(field), box(card), { pad: RING }),
              `${where} ring`,
            ).toBe(true);
            if (wrap.querySelector('#token-reveal-value')) sawReveal = true;
            checked++;
          }
          expect(await violations(document.body, WCAG), `#${group}`).toEqual(
            [],
          );
        }
        // Show on each forge's token field, Copy on the MCP address
        // and on the new-token field.
        expect(checked).toBeGreaterThanOrEqual(4);
        expect(toggles).toBeGreaterThanOrEqual(2);
        expect(sawReveal).toBe(true);
      });
    }
  }
}

// --- The room under Save ---------------------------------------------------

// The gap between two stacked cards, and the room under the visible Save row:
// to the next visible card, or to the bottom of the panels when none follows.
function saveGap(group: string) {
  const cards = all(`#${group} .card`).filter(visible);
  const cardGap = Number.parseFloat(getComputedStyle(cards[0]).marginBottom);
  const row = all(`#${group} .actions`).filter(visible).at(-1) as HTMLElement;
  const after = all('.settings-panels .card')
    .filter(visible)
    .find(
      (c) =>
        (row.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING) !==
        0,
    );
  const panels = document.querySelector('.settings-panels') as HTMLElement;
  const below = after
    ? box(after).top - box(row).bottom
    : box(panels).bottom - box(row).bottom;
  return { cardGap, below, followed: Boolean(after) };
}

const lastWithGap = (gap?: number) => {
  const m = saveGap('connections');
  const wanted = gap ?? m.cardGap;
  return (
    !m.followed && m.cardGap === wanted && Math.abs(m.below - wanted) <= 0.5
  );
};

for (const scheme of SCHEMES) {
  for (const text of [100, 175]) {
    for (const width of WIDTHS) {
      test(`Save leaves the card gap under it at ${width}px, ${text}%, ${scheme}`, async () => {
        await open({ width, scheme, text, group: 'behaviour' });
        await expect
          .poll(() => {
            const m = saveGap('behaviour');
            return m.followed && m.below >= m.cardGap - 0.5;
          })
          .toBe(true);
        expect(await violations(byId('behaviour'))).toEqual([]);
      });

      test(`Save adds no extra space when it is last at ${width}px, ${text}%, ${scheme}`, async () => {
        await open({ width, scheme, text, group: 'connections' });
        await expect.poll(() => lastWithGap()).toBe(true);
        expect(await violations(byId('connections'))).toEqual([]);
      });
    }
  }
}

test('Save and the cards share one gap: changing it moves both', async () => {
  await open({ width: 1280, group: 'connections' });
  addStyle('.settings-panels { --card-gap: 40px !important; }');
  await expect.poll(() => lastWithGap(40)).toBe(true);
});

test('a status message in the Save row keeps the card gap below it', async () => {
  await open({ width: 390, group: 'connections' });
  const status = document.querySelector(
    '#connections .actions .status',
  ) as HTMLElement;
  status.textContent =
    'Could not save settings. Check the highlighted fields and try again.';
  await expect.poll(() => lastWithGap()).toBe(true);
});

// --- Repositories: filter box and table ------------------------------------

async function openRepositories(options: Omit<Options, 'group'>) {
  await open({ ...options, group: 'repositories' });
  await expect
    .poll(() => all('#repositories-rows tr').length)
    .toBeGreaterThan(0);
}

for (const scheme of SCHEMES) {
  for (const width of WIDTHS) {
    for (const text of [100, 175]) {
      test(`${width}px, ${text}% text, ${scheme}: pills fit the filter box`, async () => {
        await openRepositories({
          width,
          scheme,
          text,
          repos: OFFERED,
        });
        const bar = document.querySelector('.filter-bar') as HTMLElement;
        const pills = all('.filter-pill', bar);
        // Six Forge pills and the three each of Ignored, Auto-update and
        // Rebase bots.
        expect(pills).toHaveLength(15);
        if (width === 320 && text === 175) {
          // Five forges at the narrowest width and largest text must wrap
          // inside the Forge group, so this keeps exercising the wrapped
          // layout.
          const forgePills = all('.filter-pill', all('.forge-scroll', bar)[0]);
          expect(forgePills).toHaveLength(6);
          // Centre, not top: a pill whose label wraps is taller and the row
          // centres it, so tops can differ within one row.
          const rows = new Set(
            forgePills.map((p) =>
              Math.round((box(p).top + box(p).height / 2) / 4),
            ),
          );
          expect(rows.size).toBeGreaterThan(1);
        }
        // A key first, so a focus from script draws the keyboard's ring.
        await userEvent.tab();
        for (const pill of pills) {
          pill.focus();
          expect(document.activeElement).toBe(pill);
          // The focus ring (outline plus offset) stays inside the box too.
          // Both boxes are read after focus, which can scroll the page.
          const cs = getComputedStyle(pill);
          const reach =
            Number.parseFloat(cs.outlineWidth) +
            Number.parseFloat(cs.outlineOffset);
          expect(reach).toBeGreaterThan(0);
          const outer = box(bar);
          const own = box(pill);
          const name = pill.textContent?.trim();
          expect(own.left - reach, name).toBeGreaterThanOrEqual(
            outer.left - 0.5,
          );
          expect(own.right + reach, name).toBeLessThanOrEqual(
            outer.right + 0.5,
          );
          expect(own.top - reach, name).toBeGreaterThanOrEqual(outer.top - 0.5);
          expect(own.bottom + reach, name).toBeLessThanOrEqual(
            outer.bottom + 0.5,
          );
        }
        expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
        // No ancestor up to the bar scrolls or clips the pills sideways.
        const clips = all('.filter-group', bar).some((el) => {
          for (
            let n: Element | null = el;
            n && n !== bar;
            n = n.parentElement
          ) {
            if (n.scrollWidth > n.clientWidth + 1) return true;
            if (getComputedStyle(n).overflowX !== 'visible') return true;
          }
          return false;
        });
        expect(clips).toBe(false);
      });

      test(`${width}px, ${text}% text, ${scheme}: the page does not scroll sideways, axe clean`, async () => {
        await openRepositories({ width, scheme, text, repos: FIVE_FORGES });
        const root = document.documentElement;
        expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
        expect(await violations(document.body, WCAG)).toEqual([]);
      });
    }

    test(`${width}px, ${scheme}: six controls share one width, axe clean`, async () => {
      await openRepositories({ width, scheme, repos: OFFERED });
      if (width <= 760) {
        const boxes = [
          ...all('.filter-bar .forge-scroll'),
          ...all('.filter-bar .search-field'),
          ...all('.filter-bar .repositories-sort'),
        ].map(box);
        expect(boxes).toHaveLength(6);
        for (const b of boxes) {
          expect(Math.abs(b.left - boxes[0].left)).toBeLessThanOrEqual(0.5);
          expect(Math.abs(b.right - boxes[0].right)).toBeLessThanOrEqual(0.5);
        }
      }
      expect(await violations(document.body, WCAG)).toEqual([]);
    });
  }
}

// --- The Forgejo token's saved hint ----------------------------------------

// The token input carried "Leave blank to keep the saved token" only as its
// placeholder: clipped at 320px, gone on focus, and shown with no token saved.
// A saved token gets a permanent helper line tied to the input and a short
// placeholder; none gets neither claim (#3372). Moved from
// tests/forgejo-token-saved-hint.spec.ts (#5931).
for (const saved of [true, false]) {
  for (const width of [320, 390, 1280]) {
    for (const scheme of SCHEMES) {
      test(`${saved ? 'a saved' : 'no saved'} Forgejo token at ${width}px, ${scheme}`, async () => {
        await open({
          width,
          scheme,
          group: 'connections',
          settings: { forgejoTokenSet: saved },
        });
        const input = byId('forgejo-token') as HTMLInputElement;
        const helper = document.getElementById('forgejo-token-saved');
        expect(visible(input)).toBe(true);
        const describedBy = /(^|\s)forgejo-token-saved(\s|$)/;

        if (saved) {
          await expect
            .poll(() => visible(byId('forgejo-token-badge')))
            .toBe(true);
          expect(helper && visible(helper)).toBe(true);
          expect(helper?.textContent).toContain('Token saved');
          expect(helper?.textContent).toContain('Leave blank to keep');
          expect(input.getAttribute('aria-describedby') ?? '').toMatch(
            describedBy,
          );
          expect(input.placeholder).toBe('Unchanged');

          // The helper sits right under the input, not behind a placeholder.
          expect(box(helper!).top).toBeGreaterThanOrEqual(box(input).bottom);
          // It uses the card's width and is not clipped.
          expect(helper!.scrollWidth).toBeLessThanOrEqual(helper!.clientWidth);
        } else {
          expect(visible(byId('forgejo-token-badge'))).toBe(false);
          expect(helper).toBeNull();
          expect(input.getAttribute('aria-describedby') ?? '').not.toMatch(
            describedBy,
          );
          expect(input.placeholder).not.toMatch(/saved|keep|blank|unchanged/i);
        }

        // The placeholder shows whole: it needs no more room than the input
        // has once its padding is taken off.
        await expect
          .poll(() => {
            const style = getComputedStyle(input);
            const ctx = document.createElement('canvas').getContext('2d')!;
            ctx.font = style.font;
            const room =
              input.clientWidth -
              Number.parseFloat(style.paddingLeft) -
              Number.parseFloat(style.paddingRight);
            return ctx.measureText(input.placeholder).width <= room;
          })
          .toBe(true);

        expect(await violations(document.body, WCAG)).toEqual([]);
      });
    }
  }
}
