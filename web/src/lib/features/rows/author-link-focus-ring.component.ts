import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { createTitleHover } from '#lib/ui/title-hover.js';
import { createRowCells } from './index.js';
import { pullRow } from './pull-row-fixture.js';

// The author link's focus ring sits inside the link's own box, because its
// parent `.author` clips overflow and a ring drawn outside was cut off (WCAG
// 2.2 SC 2.4.7 Focus Visible). The list is drawn by the page's own row
// component under the app's stylesheet, and the ring is read off the focused
// link's computed style and boxes. Moved from tests/author-link-focus-ring.spec.ts
// (#5931). Ticket #3237 (and #3684 for the phone's bottom nav).

const LONG = 'a-very-long-author-name-that-cannot-fit-in-the-cell';

const CASES = [
  { title: 'short', author: 'al', avatar: false },
  { title: 'long', author: LONG, avatar: false },
  { title: 'shortavatar', author: 'al', avatar: true },
  { title: 'longavatar', author: LONG, avatar: true },
];

const cells = createRowCells({
  ago: () => 'now',
  titleHover: createTitleHover(),
  prefetch: { enter: () => {}, leave: () => {} },
});

type Rgb = [number, number, number];

function luminance([r, g, b]: Rgb): number {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function parse(value: string) {
  const m = value.match(/rgba?\(([^)]+)\)/);
  if (!m) throw new Error(`not a colour: ${value}`);
  const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).map(Number);
  return { rgb: [r, g, b] as Rgb, alpha: a };
}

function opaqueBehind(el: Element): Rgb {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const bg = parse(getComputedStyle(node).backgroundColor);
    if (bg.alpha === 1) return bg.rgb;
  }
  return [255, 255, 255];
}

beforeEach(() => {
  document.documentElement.setAttribute('data-theme', 'light');
});

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

// The list as the page puts it: in the wrap, whose width follows the window's,
// and the region's one box the grid asks its width of.
async function open(width: number, scheme: 'light' | 'dark') {
  document.documentElement.setAttribute('data-theme', scheme);
  await page.viewport(width, 900);
  const wrap = document.body.appendChild(document.createElement('div'));
  wrap.className = 'wrap';
  const region = wrap.appendChild(document.createElement('div'));
  region.className = 'list-region';
  const box = region.appendChild(document.createElement('div'));
  const el = box.appendChild(document.createElement('div'));
  el.id = 'pr-rows';
  const list = cells.pullList<never>(el);
  const rows = CASES.map((c, i) => {
    const base = pullRow(i + 1, { title: `Bump ${c.title} from 1.0.0` });
    base.row.item = {
      ...base.row.item,
      author: c.author,
      authorUrl: `https://example.com/${c.author}`,
      authorAvatarUrl: c.avatar ? 'https://avatars.example.com/u/1' : '',
    };
    return base;
  });
  list.draw(rows, { oneLine: width >= 1191, phone: false });
  await document.fonts.ready;
  await new Promise((done) =>
    requestAnimationFrame(() => requestAnimationFrame(done)),
  );
  return el;
}

// Real keyboard focus, since :focus-visible does not match otherwise.
async function tabTo(link: HTMLElement) {
  for (let i = 0; i < 120; i++) {
    await userEvent.tab();
    if (document.activeElement === link) return;
  }
  throw new Error('Tab never reached the author link');
}

const inside = (inner: DOMRect, outer: DOMRect) =>
  inner.left >= outer.left &&
  inner.right <= outer.right &&
  inner.top >= outer.top &&
  inner.bottom <= outer.bottom;

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test(`the focus ring shows on all four sides at ${width}px, ${scheme}`, async () => {
      const list = await open(width, scheme);
      for (const c of CASES) {
        const row = [...list.querySelectorAll<HTMLElement>('.row')].find((r) =>
          r.textContent?.includes(`Bump ${c.title} from`),
        ) as HTMLElement;
        const link = row.querySelector<HTMLElement>('.author-link');
        const cell = row.querySelector<HTMLElement>('.author');
        if (!link || !cell) throw new Error(`no author link for ${c.title}`);
        expect(cell.getBoundingClientRect().width, c.title).toBeGreaterThan(0);

        await tabTo(link);
        expect(link.matches(':focus-visible'), `${c.title} focus-visible`).toBe(
          true,
        );
        link.scrollIntoView({ block: 'center', inline: 'nearest' });

        const box = link.getBoundingClientRect();
        const cellBox = cell.getBoundingClientRect();
        const style = getComputedStyle(link);
        const ringWidth = Number.parseFloat(style.outlineWidth);
        const offset = Number.parseFloat(style.outlineOffset);
        expect(style.outlineStyle, `${c.title} outline style`).toBe('solid');
        expect(ringWidth, `${c.title} ring width`).toBeGreaterThanOrEqual(2);

        // The ring is painted from `offset` to `offset + width` outside the
        // border box on every side. Outside the box (a positive reach) is what
        // the clipping cell cut off.
        const reach = Math.max(0, offset + ringWidth);
        expect(reach, `${c.title} ring reaches outside the link`).toBe(0);
        const ring = new DOMRect(
          box.x - reach,
          box.y - reach,
          box.width + reach * 2,
          box.height + reach * 2,
        );
        // Every ancestor that clips must hold the whole ring, or a side of it
        // is gone.
        for (
          let node = link.parentElement;
          node && node !== document.body;
          node = node.parentElement
        ) {
          if (getComputedStyle(node).overflowX === 'visible') continue;
          expect(
            inside(ring, node.getBoundingClientRect()),
            `${c.title}: ring inside ${node.className}`,
          ).toBe(true);
        }

        // The ring is the accent colour and clears 3:1 on what is behind it
        // (WCAG 2.2 SC 1.4.11), in this theme.
        const ink = parse(style.outlineColor).rgb;
        expect(
          contrast(ink, opaqueBehind(link)),
          `${c.title} ring contrast`,
        ).toBeGreaterThanOrEqual(3);

        // The row does not move when focus leaves.
        link.blur();
        expect(link.getBoundingClientRect().toJSON()).toEqual(box.toJSON());
        expect(cell.getBoundingClientRect().toJSON()).toEqual(cellBox.toJSON());
        expect(getComputedStyle(link).outlineStyle).not.toBe('solid');
      }
    });
  }

  test(`the author links pass axe in ${scheme}`, async () => {
    const list = await open(1280, scheme);
    const result = await axe.run(list, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    // Contrast is not skipped here (the list is not in a modal dialog), so
    // the rule must have looked at text.
    expect(
      result.passes.some((p) => p.id === 'color-contrast'),
      'contrast was checked',
    ).toBe(true);
  });
}

// The compact layout drops the author cell from 761px up to 1103px.
for (const width of [768, 820]) {
  test(`${width}px still hides the author cell`, async () => {
    const list = await open(width, 'light');
    const author = list.querySelector('.row .author') as HTMLElement;
    expect(author).not.toBeNull();
    expect(author.getBoundingClientRect().width).toBe(0);
    const activity = author.closest('.activity') as HTMLElement;
    expect(getComputedStyle(activity).display).toBe('none');
  });
}
