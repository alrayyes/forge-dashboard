import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Settings from '../routes/(app)/settings/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import { groupFromHash } from './settings-groups.js';
import FIXTURE from './settings-page.fixture.json';
import { setTimezoneSetting } from './time.svelte.js';

// The Settings page's own layout, mounted with the app's styles over a stubbed
// API: field buttons inside their borders (#4850, #4863), the room under Save
// (#4851), and the Repositories filter box and table at narrow widths and large
// text (#4855, #4868, #4886).
// Also the size of helper text and the space under each card's content.
// Moved from tests/settings-field-buttons-inside.spec.ts,
// settings-save-gap.spec.ts, repositories-filter-box-fit.spec.ts,
// repositories-table-reflow.spec.ts, settings-hint-size.spec.ts and
// card-spacing.spec.ts (#5931).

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
let overrides: Record<string, object> = {};

function answer(input: RequestInfo | URL, init?: RequestInit) {
  const path = new URL(String(input), window.location.origin).pathname;
  const method = init?.method ?? 'GET';
  if (path === '/api/v1/tokens' && method === 'POST') {
    const { token, ...listed } = FIXTURE.newToken;
    tokens.push(listed);
    return json({ ...listed, token }, 201);
  }
  if (method === 'GET' && path === '/api/v1/tokens') return json(tokens);
  if (method === 'GET' && ANSWERS.has(path))
    return json(
      overrides[path]
        ? { ...(ANSWERS.get(path) as object), ...overrides[path] }
        : ANSWERS.get(path),
    );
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
  // Fields to change in a stubbed answer from the fresh server's, by path.
  answers?: Record<string, object>;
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
  answers = {},
}: Options) {
  overrides = answers;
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
  overrides = {};
  setTimezoneSetting('');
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

// Opens the group behind a hash, with every disclosure in it open so a field
// inside one is measured too.
async function showGroup(group: string) {
  window.location.hash = group;
  // Not every wrapper with an id is a group of its own: such a hash opens the
  // group the page picks for it.
  await expect
    .poll(() => byId(groupFromHash(`#${group}`).group).hidden)
    .toBe(false);
  for (const d of all<HTMLDetailsElement>('details')) d.open = true;
}

// The new-token field only exists once a token is made.
async function makeToken() {
  await userEvent.fill(byId('token-label'), 'ci script');
  await userEvent.click(
    document.querySelector('#token-form button[type="submit"]') as HTMLElement,
  );
  await expect.poll(() => visible(byId('token-reveal-field'))).toBe(true);
  // The list is read again, so the made token has its row.
  await expect
    .poll(() => all('#api-token-list li').map((li) => li.textContent))
    .toEqual([expect.stringContaining(FIXTURE.newToken.label)]);
}

// Each button and its focus ring sit inside the field. Returns how many of
// them are Show toggles.
function expectButtonsInside(
  field: HTMLInputElement,
  buttons: HTMLElement[],
  where: string,
) {
  let toggles = 0;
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
  return toggles;
}

// Text in the field ends before the first button starts, so a long value can't
// be hidden under one; and the field's own ring stays inside its card.
async function expectFieldClear(
  field: HTMLInputElement,
  first: HTMLElement,
  where: string,
) {
  await expect
    .poll(
      () =>
        box(field).right -
        1 -
        Number.parseFloat(getComputedStyle(field).paddingRight) -
        box(first).left,
      { message: `${where} text runs under a button` },
    )
    .toBeLessThanOrEqual(0);
  field.focus();
  const card = field.closest('.card') as Element;
  expect(inside(box(field), box(card), { pad: RING }), `${where} ring`).toBe(
    true,
  );
}

// Measures every visible field with buttons in the open group.
async function checkFields(group: string) {
  let checked = 0;
  let toggles = 0;
  let sawReveal = false;
  for (const [i, wrap] of all('.token-input').filter(visible).entries()) {
    const field = wrap.querySelector('input') as HTMLInputElement;
    const buttons = all('button', wrap);
    if (buttons.length === 0) continue;
    const where = `#${group} field ${i}`;
    toggles += expectButtonsInside(field, buttons, where);
    await expectFieldClear(field, buttons[0], where);
    if (wrap.querySelector('#token-reveal-value')) sawReveal = true;
    checked++;
  }
  return { checked, toggles, sawReveal };
}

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
          await showGroup(group);
          if (group === 'integrations') await makeToken();
          const found = await checkFields(group);
          checked += found.checked;
          toggles += found.toggles;
          sawReveal ||= found.sawReveal;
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
      test(`Behaviour has no Save row and stays axe clean at ${width}px, ${text}%, ${scheme}`, async () => {
        await open({ width, scheme, text, group: 'behaviour' });
        expect(all('#behaviour .actions').filter(visible)).toEqual([]);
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

// --- The token field's saved hint ----------------------------------------

// The self-hosted forge's token input carried "Leave blank to keep the saved token" only as its
// placeholder: clipped at 320px, gone on focus, and shown with no token saved.
// A saved token gets a permanent helper line tied to the input and a short
// placeholder; none gets neither claim (#3372). Moved from
// the forge-token saved-hint spec (#5931). The ids are in the fixture.
const HINT = FIXTURE.tokenHint;
for (const saved of [true, false]) {
  for (const width of [320, 390, 1280]) {
    for (const scheme of SCHEMES) {
      test(`${saved ? 'a saved' : 'no saved'} forge token at ${width}px, ${scheme}`, async () => {
        await open({
          width,
          scheme,
          group: 'connections',
          answers: { '/api/v1/settings': { [HINT.setKey]: saved } },
        });
        const input = byId(HINT.input) as HTMLInputElement;
        const helper = document.getElementById(HINT.saved);
        expect(visible(input)).toBe(true);
        const describedBy = new RegExp(`(^|\\s)${HINT.saved}(\\s|$)`);

        if (saved) {
          await expect.poll(() => visible(byId(HINT.badge))).toBe(true);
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
          expect(visible(byId(HINT.badge))).toBe(false);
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

// --- The Time zone select on a phone ---------------------------------------

// On a phone the select sat beside its label and was cut to "Browser default
// (Europe/Amst". The label sits above it and the select takes the card's
// width, so the whole selected zone reads (#3366). Moved from
// tests/timezone-select-phone.spec.ts (#5931).
const zoneSelect = () => byId('timezone-select') as HTMLSelectElement;

// How far the selected option's text runs past the select's room for it.
function textOverflow(): number {
  const style = getComputedStyle(zoneSelect());
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const text = zoneSelect().selectedOptions[0].textContent ?? '';
  const room =
    zoneSelect().clientWidth -
    Number.parseFloat(style.paddingLeft) -
    Number.parseFloat(style.paddingRight) -
    24; // the dropdown arrow, with slack: Chromium reserves about 21px
  return ctx.measureText(text).width - room;
}

for (const width of [320, 390]) {
  test(`at ${width}px the Time zone label sits above a full-width select`, async () => {
    await open({ width, group: 'display' });
    const label = box(document.querySelector('label[for="timezone-select"]')!);
    const field = box(zoneSelect());
    const card = box(document.querySelector('.timezone-row')!).width;
    expect(label.bottom).toBeLessThanOrEqual(field.top);
    expect(field.width).toBeGreaterThanOrEqual(card - 1);
  });

  test(`at ${width}px the default zone shows whole`, async () => {
    await open({ width, group: 'display' });
    await expect.poll(textOverflow).toBeLessThanOrEqual(0);
  });

  test(`at ${width}px a long zone shows whole below the select and does not overflow`, async () => {
    await open({ width, group: 'display' });
    // The saved zone is read once per page load, so it is set as the read does.
    setTimezoneSetting('America/Argentina/Buenos_Aires');
    await expect
      .poll(() => byId('timezone-preview').textContent)
      .toContain('America/Argentina/Buenos_Aires');
    const root = document.documentElement;
    expect(root.scrollWidth - root.clientWidth).toBeLessThanOrEqual(0);
  });
}

test('the Time zone label stays bound to the select and axe is clean', async () => {
  await open({ width: 320, group: 'display' });
  expect(
    (document.querySelector('label[for="timezone-select"]') as HTMLLabelElement)
      .control,
  ).toBe(zoneSelect());
  expect(
    await violations(document.querySelector('.timezone-row')!, [
      ...WCAG,
      'wcag22aa',
    ]),
  ).toEqual([]);
});

test('from 760px the Time zone label and select still share a row', async () => {
  await open({ width: 900, group: 'display' });
  const label = box(document.querySelector('label[for="timezone-select"]')!);
  const field = box(zoneSelect());
  const row = box(document.querySelector('.timezone-row')!).width;
  // Same row, and the select keeps its own width rather than filling the card.
  expect(label.bottom).toBeGreaterThan(field.top);
  expect(field.width).toBeLessThan(row - 1);
});

// --- Regex colours in ignored titles ---------------------------------------

// The regex of each ignored title pattern is drawn in token styles (#4852).
// The server stands in with a pattern that has every token class. The text,
// the row's size and the names the buttons carry must stay as they were. Moved
// from tests/settings-ignore-regex-colour.spec.ts (#5931).
const PATTERN = '^(a|b)\\(web\\)[a-z\\]]{2,3}x+$';
const PLAIN = 'Weekly report';
const KINDS = ['anchor', 'escape', 'group', 'class', 'quantifier', 'literal'];
const ignoredTitles = {
  '/api/v1/settings': { ignoredTitles: [PATTERN, PLAIN] },
};
const code = (index: number) =>
  byId('ignored-titles').querySelectorAll('li')[index].querySelector('code')!;

// How each token class is drawn, by class name.
function drawn() {
  const out: Record<string, string[]> = {};
  for (const s of all('span', code(0))) {
    const kind = s.className.replace('rx-', '');
    const cs = getComputedStyle(s);
    out[kind] = [
      cs.color,
      cs.fontWeight,
      cs.fontStyle,
      cs.textDecorationLine,
      cs.textDecorationStyle,
    ];
  }
  return out;
}

for (const width of [390, 1280]) {
  test(`the ignored titles keep their text, names and row size at ${width}px`, async () => {
    await open({ width, group: 'behaviour', answers: ignoredTitles });
    for (const [i, text] of [PATTERN, PLAIN].entries()) {
      await expect.poll(() => code(i).textContent).toBe(text);
      expect(
        all('button').some(
          (b) => b.getAttribute('aria-label') === `Remove ${text}`,
        ),
      ).toBe(true);
      await expect
        .element(
          page.getByRole('button', { name: `Remove ${text}`, exact: true }),
        )
        .toBeVisible();
      // The same text with no spans, in the same box, has the same size.
      const el = code(i);
      const own = box(el);
      const clone = el.cloneNode(false) as HTMLElement;
      clone.textContent = el.textContent;
      el.after(clone);
      const plain = box(clone);
      clone.remove();
      // Bold and italic faces can differ by a fraction of a pixel in advance
      // width, so the width has a pixel of slack. The height is what shows a
      // changed wrap, so it is exact.
      expect(Math.abs(own.width - plain.width)).toBeLessThan(1);
      expect(own.height).toBeCloseTo(plain.height, 1);
    }
  });
}

for (const scheme of SCHEMES) {
  for (const width of [390, 1280]) {
    test(`every regex token class is drawn distinctly and axe passes, ${scheme}, ${width}px`, async () => {
      await open({ width, scheme, group: 'behaviour', answers: ignoredTitles });
      await expect.poll(() => visible(code(0))).toBe(true);
      const styles = drawn();
      expect(Object.keys(styles).sort()).toEqual([...KINDS].sort());
      expect(new Set(Object.values(styles).map((s) => s[0])).size).toBe(
        KINDS.length,
      );
      expect(await violations(byId('issue-settings'), WCAG)).toEqual([]);
    });
  }
}

test('with forced colours the regex token classes still differ by text style', async () => {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  try {
    await open({ width: 1280, group: 'behaviour', answers: ignoredTitles });
    await expect.poll(() => code(0).textContent).toBe(PATTERN);
    const styles = drawn();
    const shapes = Object.entries(styles)
      .filter(([kind]) => kind !== 'literal')
      .map(([, s]) => s.slice(1).join('|'));
    expect(new Set(shapes).size).toBe(KINDS.length - 1);
    expect(shapes).not.toContain(styles.literal.slice(1).join('|'));
  } finally {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value: 'none' }],
    });
  }
});

// --- Helper text size ------------------------------------------------------

// The Behaviour cards open with a `.field-hint` outside any `.field`, so the
// `.field .field-hint` rule missed them and they fell back to 16px, the size
// of the labels and inputs (#3365). Card-level hints get the helper style too.
// Moved from tests/settings-hint-size.spec.ts (#5931).
const HINT_GROUPS = ['display', 'connections', 'behaviour', 'integrations'];

// Each visible hint in the group that has the wrong size, and how many were read.
function hintSizes(group: string) {
  const hints = all(`#${group} .field-hint`).filter(visible);
  const misfits = hints.flatMap((el) => {
    const cardLevel = el.closest('.field') === null;
    const style = getComputedStyle(el);
    const size = Number.parseFloat(style.fontSize);
    const lineHeight = Number.parseFloat(style.lineHeight) || 1.5 * size;
    const lines = Math.round(box(el).height / lineHeight);
    const text = (el.textContent ?? '').trim().slice(0, 40);
    const [min, max] = cardLevel && lines > 2 ? [13, 14] : [12, 16];
    const ok = size < 16 && size >= min && (max === 16 || size <= max);
    return ok ? [] : [`${text}: ${size}px`];
  });
  return { read: hints.length, misfits };
}

for (const scheme of SCHEMES) {
  for (const group of HINT_GROUPS) {
    test(`${group} helper text is smaller than the controls in ${scheme}`, async () => {
      await open({ width: 320, scheme, group });
      if (group === 'integrations') {
        // Its one hint shows with a new token.
        await userEvent.fill(byId('token-label'), 'ci script');
        await userEvent.click(
          document.querySelector(
            '#token-form button[type="submit"]',
          ) as HTMLElement,
        );
        await expect.poll(() => visible(byId('token-reveal-field'))).toBe(true);
      }
      // Display has no helper text: only the overflow is checked there.
      if (group !== 'display') expect(hintSizes(group).read).toBeGreaterThan(0);
      await expect.poll(() => hintSizes(group).misfits).toEqual([]);
      const root = document.documentElement;
      expect(root.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    });
  }
}

// --- No tall empty space in the cards --------------------------------------

// The cards carried tall empty space under their content, from empty status
// lines that kept a minimum height and from empty states that borrowed the
// boards' 28px padding (#1109). Moved from tests/card-spacing.spec.ts (#5931).
const MAX_TRAILING_GAP = 8;

// The space between each visible card's lowest content and its own padding.
function trailingGaps() {
  return all('.card')
    .filter(visible)
    .map((card) => {
      const outer = box(card);
      const padding = Number.parseFloat(getComputedStyle(card).paddingBottom);
      let bottom = outer.top;
      for (const el of all('*', card)) {
        const rect = box(el);
        if (rect.height === 0 || rect.width === 0) continue;
        // An empty state's own padding is the space under its text.
        const inner = el.classList.contains('empty-state')
          ? rect.bottom - Number.parseFloat(getComputedStyle(el).paddingBottom)
          : rect.bottom;
        bottom = Math.max(bottom, inner);
      }
      return {
        card: card.querySelector('h2')?.textContent?.trim() ?? card.className,
        gap: Math.round(outer.bottom - padding - bottom),
      };
    });
}

for (const group of [...HINT_GROUPS, 'repositories']) {
  test(`only the card's own padding trails the content in ${group}`, async () => {
    await open({ width: 1280, group });
    expect(trailingGaps().length).toBeGreaterThan(0);
    await expect
      .poll(() => trailingGaps().filter((c) => c.gap > MAX_TRAILING_GAP))
      .toEqual([]);
  });
}
