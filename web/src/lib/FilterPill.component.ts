import { createRawSnippet, mount, unmount } from 'svelte';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { cdp, page } from 'vitest/browser';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './data/forges';
import FilterPill, { type CiFilterStatus } from './FilterPill.svelte';

// The pull request overview's CI filter draws the same glyphs, tones and
// pressed look as the Main branches status filter, from this one pill, so one
// shape means one state on every page (#4246). The pills are mounted the way
// the page draws them, inside `.filter-bar .quick-pills[data-group="ci"]`,
// with the app's stylesheet. The dark look hangs on the root's data-theme.

const STATES: {
  label: string;
  status: CiFilterStatus;
  glyph: string;
  tone: string;
  bg: string;
}[] = [
  {
    label: 'Failing',
    status: 'failed',
    glyph: 'cross',
    tone: '--critical',
    bg: '--critical-bg',
  },
  {
    label: 'Running',
    status: 'running',
    glyph: 'arc',
    tone: '--warning',
    bg: '--warning-bg',
  },
  {
    label: 'Queued',
    status: 'queued',
    glyph: 'hourglass',
    tone: '--queued',
    bg: '--queued-bg',
  },
  {
    label: 'Passing',
    status: 'passed',
    glyph: 'check',
    tone: '--good',
    bg: '--good-bg',
  },
  {
    label: 'Cancelled',
    status: 'cancelled',
    glyph: 'stop',
    tone: '--ink-2',
    bg: '--neutral-bg',
  },
  {
    label: 'No checks',
    status: 'none',
    glyph: 'slash',
    tone: '--ink-2',
    bg: '--neutral-bg',
  },
];

const word = (text: string) =>
  createRawSnippet(() => ({ render: () => `<span>${text}</span>` }));

let mounted: ReturnType<typeof mount>[] = [];

// Every pill, All first, in the group the page puts them in. `pressed` is the
// label that reads as picked.
function draw(pressed: string | null = null) {
  const bar = document.createElement('div');
  bar.className = 'filter-bar';
  const group = document.createElement('div');
  group.className = 'quick-pills';
  group.dataset.group = 'ci';
  bar.append(group);
  document.body.append(bar);
  const add = (label: string, status?: CiFilterStatus) =>
    mounted.push(
      mount(FilterPill, {
        target: group,
        props: {
          pressed: pressed === label,
          count: 3,
          status,
          children: word(label),
        },
      }),
    );
  add('All');
  for (const s of STATES) add(s.label, s.status);
  return group;
}

const pillOf = (group: Element, label: string) =>
  [...group.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
    new RegExp(`^${label}( \\d+)?$`).test(
      (b.textContent ?? '').replace(/\s+/g, ' ').trim(),
    ),
  ) as HTMLButtonElement;

// The bar's pills show from 761px up; a phone has them in the Filters sheet.
beforeEach(() => page.viewport(1280, 800));

afterEach(() => {
  for (const m of mounted) unmount(m);
  mounted = [];
  resetForgeCapabilities();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

test('each CI filter pill shows its glyph before the word, and All does not', () => {
  const group = draw();
  for (const { label, glyph } of STATES) {
    const button = pillOf(group, label);
    const svgs = [...button.querySelectorAll('svg.check-glyph')].filter(
      (svg) => getComputedStyle(svg).display !== 'none',
    );
    expect(svgs, label).toHaveLength(1);
    expect(
      button.querySelectorAll(`svg[data-glyph="${glyph}"]`),
      label,
    ).toHaveLength(1);
    expect(
      button.querySelector('svg.check-glyph')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(button.firstElementChild?.tagName.toLowerCase()).toBe('svg');
  }
  expect(pillOf(group, 'All').querySelectorAll('svg')).toHaveLength(0);
});

test('the pill is named by its word and its count, not its glyph', async () => {
  draw();
  for (const { label } of STATES) {
    await expect
      .element(
        page.getByRole('button', {
          name: new RegExp(`^${label}( \\d+)?$`),
        }),
      )
      .toBeVisible();
  }
});

test('only the glyph is coloured until the pill is pressed', () => {
  const group = draw();
  const colours = STATES.map(({ label }) => {
    const button = pillOf(group, label);
    return {
      glyph: getComputedStyle(button.querySelector('svg') as Element).color,
      word: getComputedStyle(button).color,
      bg: getComputedStyle(button).backgroundColor,
    };
  });
  // Cancelled and No checks share the neutral tone, so the glyph shape is
  // what tells them apart (the other three differ by colour too).
  expect(colours).toHaveLength(STATES.length);
  expect(colours.every((c) => c.word === colours[0].word)).toBe(true);
  expect(colours.every((c) => c.bg === colours[0].bg)).toBe(true);
  expect(new Set(colours.map((c) => c.glyph)).size).toBe(
    new Set(STATES.map((s) => s.tone)).size,
  );
});

for (const scheme of ['light', 'dark'] as const) {
  for (const { label, tone, bg } of STATES) {
    test(`a pressed ${label} pill takes its state's pair and an inset ring, with no tick, in ${scheme}`, () => {
      document.documentElement.setAttribute('data-theme', scheme);
      const button = pillOf(draw(label), label);
      expect(button.getAttribute('aria-pressed')).toBe('true');

      const probe = document.createElement('i');
      document.body.append(probe);
      const resolved = (v: string) => {
        probe.style.color = `var(${v})`;
        return getComputedStyle(probe).color;
      };
      const style = getComputedStyle(button);

      expect(style.backgroundColor).toBe(resolved(bg));
      expect(style.color).toBe(resolved(tone));
      expect(style.boxShadow).toContain('inset');
      expect(style.boxShadow).toContain(resolved(tone));
      // The glyph and the ring carry the pick, so the tick goes.
      expect(['none', 'normal']).toContain(
        getComputedStyle(button, '::before').content,
      );
    });
  }
}

test("All keeps the shared pill's accent tint when pressed", () => {
  const all = pillOf(draw('All'), 'All');
  const probe = document.createElement('i');
  probe.style.color = 'var(--accent-tint)';
  document.body.append(probe);

  expect(all.getAttribute('aria-pressed')).toBe('true');
  expect(getComputedStyle(all).backgroundColor).toBe(
    getComputedStyle(probe).color,
  );
});

test('the Running glyph spins', () => {
  const running = pillOf(draw(), 'Running');
  const arc = getComputedStyle(
    running.querySelector('.check-glyph-arc') as Element,
  );
  const clock = getComputedStyle(
    running.querySelector('.check-glyph-clock') as Element,
  );

  expect([arc.display, clock.display, arc.animationName]).toEqual([
    'block',
    'none',
    'check-spin',
  ]);
});

test('under reduced motion the Running glyph shows a still clock', async () => {
  const running = pillOf(draw(), 'Running');
  const style = (name: string) =>
    getComputedStyle(running.querySelector(`.check-glyph-${name}`) as Element);
  expect([style('arc').display, style('clock').display]).toEqual([
    'block',
    'none',
  ]);

  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  try {
    await expect
      .poll(() => [style('arc').display, style('clock').display])
      .toEqual(['none', 'block']);
    await expect
      .element(running.querySelector('svg[data-glyph="clock"]') as SVGElement)
      .toBeVisible();
  } finally {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
    });
  }
});

test('pressing a pill does not change its width, not even for a moment', async () => {
  const group = draw();
  const pills = [...group.querySelectorAll<HTMLButtonElement>('button')];
  const widths = () => pills.map((p) => p.getBoundingClientRect().width);
  const before = widths();
  expect(before.every((w) => w > 0)).toBe(true);

  const jumps: number[][] = [];
  const watch = new ResizeObserver(() => {
    const now = widths();
    if (now.some((w, i) => w !== before[i])) jumps.push(now);
  });
  for (const p of pills) watch.observe(p, { box: 'border-box' });

  const frame = () =>
    new Promise<void>((r) =>
      requestAnimationFrame(() => requestAnimationFrame(() => r())),
    );
  for (const { label } of STATES) {
    // The stylesheet keys the pressed look on aria-pressed, so the press is
    // that attribute, set on the pill the page would set it on.
    for (const p of pills) p.setAttribute('aria-pressed', 'false');
    const pill = pillOf(group, label);
    pill.setAttribute('aria-pressed', 'true');
    await frame();
    // Looping animations (the spinner) are not a press effect.
    const running = () =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState !== 'paused' &&
            a.playState !== 'finished' &&
            a.effect?.getComputedTiming().iterations !== Infinity,
        );
    while (running().length > 0)
      await Promise.all(
        running().map((a) => a.finished.catch(() => undefined)),
      );
    await frame();
    expect(jumps, `${label} pressed`).toEqual([]);
  }
  watch.disconnect();
});

// One rule for every pill on every page (#8337): the words, then the count,
// one space between, so a screen reader speaks "Failing 3" and nothing else.
const padded = (text: string) =>
  createRawSnippet(() => ({ render: () => `<span>${text}\n   </span>` }));

test('a count follows the words with one space, whatever the words end in', async () => {
  const group = draw();
  const extra = document.createElement('div');
  document.body.append(extra);
  mounted.push(
    mount(FilterPill, {
      target: extra,
      props: { pressed: false, count: 7, children: padded('Merging') },
    }),
  );
  const button = extra.querySelector('button') as HTMLButtonElement;
  expect(button.textContent?.replace(/\s+/g, ' ').trim()).toBe('Merging 7');
  await expect
    .element(page.getByRole('button', { name: 'Merging 7', exact: true }))
    .toBeVisible();
  expect(group).toBeTruthy();
});

test('a pill has no way to lead with its count', () => {
  const group = draw();
  for (const b of group.querySelectorAll('button')) {
    const first = [...b.childNodes].find(
      (n) => n.nodeType === 1 || (n.textContent ?? '').trim() !== '',
    );
    expect(
      (first as Element | undefined)?.classList?.contains('filter-pill-count'),
    ).not.toBe(true);
  }
});

// A forge's pill carries the forge's mark beside its name (#8490). The mark is
// decoration: the name alone still names the pill.
function drawForge(forge: string, label: string, pressed = false) {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { brandMark: 'github' } },
    { forge: 'plain', capabilities: { brandMark: null } },
  ] as never);
  const target = document.createElement('div');
  target.className = 'filter-bar';
  document.body.append(target);
  mounted.push(
    mount(FilterPill, {
      target,
      props: { pressed, forge, count: 2, children: word(label) },
    }),
  );
  return target.querySelector('button') as HTMLButtonElement;
}

test("a forge pill leads with the forge's mark and keeps its name", async () => {
  const button = drawForge('github', 'GitHub');
  const mark = button.firstElementChild;
  expect(mark?.getAttribute('data-mark')).toBe('github');
  expect(mark?.getAttribute('aria-hidden')).toBe('true');
  await expect
    .element(page.getByRole('button', { name: 'GitHub 2', exact: true }))
    .toBeVisible();
});

test('a forge with no mark has a pill of words only', () => {
  expect(drawForge('plain', 'Plain').querySelector('svg')).toBeNull();
});

// GitHub allows its mark in black, white and a few greys, never the accent.
for (const scheme of ['light', 'dark'] as const) {
  test(`a pressed forge pill keeps its mark in the text ink, in ${scheme}`, () => {
    document.documentElement.setAttribute('data-theme', scheme);
    const button = drawForge('github', 'GitHub', true);
    const probe = document.createElement('i');
    probe.style.color = 'var(--ink)';
    document.body.append(probe);
    const mark = button.querySelector('svg.forge-mark') as Element;
    expect(getComputedStyle(mark).color).toBe(getComputedStyle(probe).color);
  });
}
